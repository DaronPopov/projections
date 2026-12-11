//! GitHub's side of CI artifacts, through `gh`: which runs' artifacts are the
//! repository's own CI output, downloading one (or saying why there is none
//! yet), and authenticating an imported artifact by its attestation.
//!
//! A run's artifact is the repository's own CI output only when GitHub's API
//! says the run completed, ran in this repository for a `push` or a
//! `pull_request` whose head is this repository (never a fork), and ran a
//! workflow file of this repository that runs the Projections Action: one the
//! user configuration's `ciWorkflows` (or `--ci-workflow`) names, else one
//! whose file on the default branch uses `githubnext/projections`. Its
//! conclusion doesn't matter ([`Stage`]).
//!
//! When no run was accepted, but a rejected one ran a workflow file that uses
//! the Action at the commit it ran for, the reason names that run and why it
//! wasn't counted ([`Unrecognized`]): its file isn't on the default branch, or
//! doesn't use the Action there, or the configuration doesn't name it.
//! Discovery itself never trusts a branch's own copy of a workflow file.

use super::Origin;
use crate::{
    artifact,
    runtime::{ProcessFailure, Runner},
};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    cell::RefCell,
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};

/// The events the Projections Action runs on.
const EVENTS: [&str; 2] = ["push", "pull_request"];

/// What looking for a commit's artifact found.
pub enum Download {
    /// The downloaded artifact's directory.
    Found(PathBuf),
    /// Why there is none: a run still queued or in progress, one that finished
    /// without publishing it, a run of a workflow file using the Action that
    /// wasn't counted as the Projections workflow ([`Unrecognized`]), or no
    /// run of the Projections workflow at all ([`NOT_RUN`]).
    Absent(String),
}

/// Why CI has no artifact for a commit no run of the Projections workflow ran
/// for. GitHub lists no run its triggers skipped (a `pull_request` `paths`
/// filter that matches none of the pull request's files, say), so that is the
/// usual cause; a commit never pushed has none either. A run that did run, of
/// a workflow file not counted as the Projections workflow, is said instead
/// when its file uses the Action ([`Unrecognized`]).
pub const NOT_RUN: &str = "no run of the Projections workflow ran for it (its triggers, such as a `paths` filter, may have skipped it), so CI has no extraction of it";

/// How far a run of the Projections workflow has got, as GitHub's API
/// reports it: still queued or in progress (its artifact may yet come), or
/// completed. A completed run's artifact counts whatever its conclusion: the
/// Action uploads it before it fails the job for `enforce` or
/// `fail-on-error`, and another step's or job's failure doesn't change what it
/// uploaded, so a run that failed (a structural rule, say) published the
/// extraction it projected all the same. Rules judge one extraction; comparing
/// is separate, and the artifact is verified either way. A run that failed
/// before the Projections step published none, which [`GitHub::download`]
/// reports with its conclusion.
#[derive(Debug, PartialEq, Eq)]
pub enum Stage {
    /// Queued, in progress or waiting: its `status`.
    Pending(String),
    /// Completed: its `conclusion` (`success`, `failure`, `cancelled`, …).
    Completed(String),
}

impl Stage {
    /// The stage of `run`, an Actions run from GitHub's API.
    pub fn of(run: &Value) -> Self {
        match run["status"].as_str() {
            Some(status) if status != "completed" => Self::Pending(status.to_owned()),
            _ => Self::Completed(run["conclusion"].as_str().unwrap_or("unknown").to_owned()),
        }
    }
}

/// `gh` for this checkout's `origin` repository.
pub struct GitHub<'a> {
    runner: &'a Runner,
    host: String,
    repository: String,
    program: String,
    environment: BTreeMap<String, String>,
    root: PathBuf,
    workflows: &'a [String],
    /// What each workflow file read on the default branch is, by path.
    default_branch: RefCell<BTreeMap<String, OnDefaultBranch>>,
}

/// What a workflow file on the default branch is, as far as the Projections
/// Action goes.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum OnDefaultBranch {
    /// It isn't there (GitHub's 404).
    Absent,
    /// It's there, but doesn't use the Action.
    WithoutAction,
    /// It's there and uses the Action.
    WithAction,
}

/// A run whose workflow file is a candidate ([`candidate`]) but wasn't
/// accepted as the Projections workflow.
struct Rejected {
    id: u64,
    workflow: String,
    /// The commit it ran for, where its workflow file is read.
    commit: String,
}

/// The runs of `rejected` (newest first) that ran a workflow file revision no
/// earlier one did: a workflow file is read once at each commit a run ran for,
/// so a merge commit's copy and its second parent's are each checked.
fn file_revisions(rejected: &[Rejected]) -> Vec<&Rejected> {
    let mut read = BTreeSet::new();
    rejected
        .iter()
        .filter(|run| read.insert((run.workflow.as_str(), run.commit.as_str())))
        .collect()
}

impl<'a> GitHub<'a> {
    /// `gh` for the `origin` repository, accepting the workflow files
    /// `workflows` names (paths or file names), or, when it names none, those
    /// that use the Projections Action on the default branch.
    pub fn new(runner: &'a Runner, workflows: &'a [String]) -> Result<Self> {
        let (host, repository) = super::origin(runner)?;
        let environment = runner.environment(&[
            "HOME".into(),
            "GH_TOKEN".into(),
            "GITHUB_TOKEN".into(),
            "GH_ENTERPRISE_TOKEN".into(),
            "GH_CONFIG_DIR".into(),
            "XDG_CONFIG_HOME".into(),
            "APPDATA".into(),
            "LOCALAPPDATA".into(),
            "USERPROFILE".into(),
            "PROJECTIONS_GH".into(),
        ])?;
        // `PROJECTIONS_GH` names another gh executable.
        let program = environment.get("PROJECTIONS_GH").cloned().unwrap_or_else(|| "gh".into());
        Ok(Self {
            runner,
            host,
            repository,
            program,
            environment,
            root: runner.repository_root()?,
            workflows,
            default_branch: RefCell::default(),
        })
    }

    /// The host and `OWNER/REPO` it reads.
    pub fn origin(&self) -> (&str, &str) {
        (&self.host, &self.repository)
    }

    fn gh(&self, arguments: &[&str]) -> Result<String> {
        let mut argv = vec![self.program.clone()];
        argv.extend(arguments.iter().map(|argument| (*argument).to_owned()));
        Ok(self
            .runner
            .run_argv(&argv, &self.root, None, 60_000, &self.environment)
            .with_context(|| format!("gh {} failed", arguments.join(" ")))?
            .stdout)
    }

    fn api(&self, path: &str) -> Result<Value> {
        artifact::parse(&self.gh(&["api", "--hostname", &self.host, path])?)
    }

    /// The workflow file of `run` (an Actions run from GitHub's API) when its
    /// artifact is this repository's own CI output, with the basis it was
    /// accepted on ([`Basis`]), else `None`. It fails when GitHub can't say
    /// whether the workflow uses the Action, rather than calling it ineligible.
    pub fn accepted(&self, run: &Value) -> Result<Option<(String, Basis)>> {
        let Some(workflow) = candidate(run, &self.repository) else {
            return Ok(None);
        };
        let basis = if self.workflows.is_empty() {
            self.runs_action(&workflow)?.then_some(Basis::UsesAction)
        } else {
            names(self.workflows, &workflow).then_some(Basis::Configured)
        };
        Ok(basis.map(|basis| (workflow, basis)))
    }

    /// Whether the workflow file at `path` on the default branch uses the
    /// Projections Action: not when it's absent there (GitHub's 404), and an
    /// error when it can't be read (authentication, rate limits, transport).
    fn runs_action(&self, path: &str) -> Result<bool> {
        Ok(self.on_default_branch(path)? == OnDefaultBranch::WithAction)
    }

    /// What the workflow file at `path` is on the default branch, read once.
    fn on_default_branch(&self, path: &str) -> Result<OnDefaultBranch> {
        if let Some(known) = self.default_branch.borrow().get(path) {
            return Ok(*known);
        }
        let state = match self.workflow_uses_action(path, None) {
            Ok(None) => OnDefaultBranch::Absent,
            Ok(Some(false)) => OnDefaultBranch::WithoutAction,
            Ok(Some(true)) => OnDefaultBranch::WithAction,
            Err(error) => {
                return Err(error.context(format!("couldn't read {path} on the default branch of {}", self.repository)));
            }
        };
        self.default_branch.borrow_mut().insert(path.to_owned(), state);
        Ok(state)
    }

    /// Whether the workflow file at `path` uses the Projections Action at
    /// `reference` (the default branch without one): `None` when it's absent
    /// there (GitHub's 404), and an error when it can't be read.
    fn workflow_uses_action(&self, path: &str, reference: Option<&str>) -> Result<Option<bool>> {
        let mut contents = format!("repos/{}/contents/{path}", self.repository);
        // Without a ref, the contents API reads the default branch.
        if let Some(reference) = reference {
            contents.push_str(&format!("?ref={reference}"));
        }
        match self.gh(&[
            "api",
            "--hostname",
            &self.host,
            "-H",
            "Accept: application/vnd.github.raw+json",
            &contents,
        ]) {
            Ok(text) => Ok(Some(uses_action(&text))),
            Err(error) if not_found(&error) => Ok(None),
            Err(error) => Err(error),
        }
    }

    /// Why no run of `rejected` (newest first) counted, when one of them ran a
    /// workflow file that uses the Action at the commit it ran for: the first
    /// such run's [`Unrecognized`] reason. Best effort: a file that can't be
    /// read there says nothing, and `None` leaves [`NOT_RUN`] to explain.
    fn unrecognized(&self, rejected: &[Rejected]) -> Option<String> {
        for run in file_revisions(rejected) {
            let Ok(Some(true)) = self.workflow_uses_action(&run.workflow, Some(&run.commit)) else {
                continue;
            };
            let default_branch = self.default_branch.borrow().get(&run.workflow).copied();
            if let Some(reason) = Unrecognized::of(!self.workflows.is_empty(), default_branch) {
                return Some(reason.explain(run.id, &run.workflow));
            }
        }
        None
    }

    /// Downloads into `base/<run>` the `projections` artifact of the newest
    /// completed run ([`Stage`]) that projected `commit` and whose artifact is this
    /// repository's own CI output, recording the run beside it
    /// (`base/<run>.json`). Runs are looked up by the commit they ran for; a
    /// pull request's run projects GitHub's merge commit instead, so a merge
    /// commit is also looked up through the pull request runs of its second
    /// parent (the pull request's head), and every downloaded artifact must
    /// name `commit` as what it projected. Without one, [`Download::Absent`]
    /// says why. An artifact without its manifest fails.
    pub fn download(&self, commit: &str, base: &Path) -> Result<Download> {
        let mut lookups = vec![(commit.to_owned(), false)];
        // The commit was captured, so it's in the checkout.
        let parents = self.runner.git_text(&self.root, &["rev-list", "--parents", "-n", "1", commit])?;
        if let [_, _, head] = parents.split_whitespace().collect::<Vec<_>>()[..] {
            lookups.push((head.to_owned(), true));
        }
        let mut pending = Vec::new();
        let mut unpublished = Vec::new();
        let mut rejected = Vec::new();
        let mut ran = false;
        for (head_sha, pull_requests_only) in lookups {
            let runs = self.api(&format!("repos/{}/actions/runs?head_sha={head_sha}&per_page=20", self.repository))?;
            for run in runs["workflow_runs"].as_array().into_iter().flatten() {
                let Some(id) = run["id"].as_u64().filter(|id| *id > 0) else {
                    continue;
                };
                if pull_requests_only && run["event"] != "pull_request" {
                    continue;
                }
                let Some((workflow, basis)) = self.accepted(run)? else {
                    if let Some(workflow) = candidate(run, &self.repository) {
                        rejected.push(Rejected {
                            id,
                            workflow,
                            commit: head_sha.clone(),
                        });
                    }
                    continue;
                };
                ran = true;
                let conclusion = match Stage::of(run) {
                    Stage::Pending(status) => {
                        pending.push(format!("run {id} is {status}"));
                        continue;
                    }
                    Stage::Completed(conclusion) => conclusion,
                };
                match self.download_run(id, &workflow, basis, base)? {
                    Some(directory) if projected(&directory) == Some(commit.to_owned()) => {
                        return Ok(Download::Found(directory));
                    }
                    // It projected another commit: an earlier merge commit of the same pull request, say.
                    Some(_) => {}
                    None => unpublished.push(format!("run {id} finished {conclusion}")),
                }
            }
        }
        // Only when nothing counted, so finding an artifact costs no more calls.
        if !ran && let Some(reason) = self.unrecognized(&rejected) {
            return Ok(Download::Absent(reason));
        }
        Ok(Download::Absent(absent(ran, &pending, &unpublished)))
    }

    /// Downloads run `id`'s `projections` artifact into `base/<id>` (once),
    /// recording the run beside it; `None` when the run has no such artifact.
    fn download_run(&self, id: u64, workflow: &str, basis: Basis, base: &Path) -> Result<Option<PathBuf>> {
        let artifacts = self.api(&format!("repos/{}/actions/runs/{id}/artifacts?name=projections", self.repository))?;
        let available = artifacts["artifacts"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|artifact| artifact["name"] == "projections" && artifact["expired"] != true);
        if !available {
            return Ok(None);
        }
        let target = base.join(id.to_string());
        crate::cache::private_directory(base)?;
        if !target.join(super::MANIFEST).is_file() {
            let staging = tempfile::Builder::new().prefix(".staging-").tempdir_in(base)?;
            let directory = staging.path().to_string_lossy().into_owned();
            let repository = format!("{}/{}", self.host, self.repository);
            let run = id.to_string();
            self.gh(&[
                "run",
                "download",
                &run,
                "--repo",
                &repository,
                "--name",
                "projections",
                "--dir",
                &directory,
            ])?;
            let staged = staging.keep();
            if fs::rename(&staged, &target).is_err() {
                let _ = fs::remove_dir_all(&staged);
            }
        }
        // A run with no artifact is `None`; an artifact without its manifest is broken, not absent.
        ensure!(
            target.join(super::MANIFEST).is_file(),
            "Run {id}'s projections artifact has no {}: it isn't a Projections CI artifact, or it didn't download whole",
            super::MANIFEST
        );
        // The record, not the artifact's own manifest, says whose run it is,
        // and on what basis its workflow was accepted.
        let record = json!({"host": self.host, "repository": self.repository, "run": id,
            "workflow": workflow, "basis": basis.as_str()});
        fs::write(super::record_path(&target), serde_json::to_vec(&record)?)?;
        Ok(Some(target))
    }

    /// The run that published the imported artifact whose manifest is at
    /// `path`, when its attestation verifies (`gh attestation verify`) and
    /// names a run whose artifact is this repository's own CI output.
    pub fn attested(&self, path: &Path, manifest: &Value) -> Result<Origin> {
        let claimed = format!(
            "{}/{}",
            manifest["repository"]["owner"].as_str().unwrap_or_default(),
            manifest["repository"]["name"].as_str().unwrap_or_default()
        );
        anyhow::ensure!(
            claimed.eq_ignore_ascii_case(&self.repository),
            "its manifest names {claimed}, not {}",
            self.repository
        );
        let id = manifest["run"]["id"]
            .as_u64()
            .filter(|id| *id > 0)
            .context("its manifest names no run")?;
        let file = path.to_string_lossy();
        let verified = artifact::parse(&self.gh(&[
            "attestation",
            "verify",
            &file,
            "--repo",
            &self.repository,
            "--hostname",
            &self.host,
            "--format",
            "json",
        ])?)?;
        let prefix = format!("https://{}/{}", self.host, self.repository).to_ascii_lowercase();
        let signed = verified
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|result| signed_workflow(&result["verificationResult"]["signature"]["certificate"], &prefix, id))
            .collect::<Vec<_>>();
        anyhow::ensure!(!signed.is_empty(), "no attestation names run {id} of {}", self.repository);
        // Completed, as a download's run must be, whatever its conclusion ([`Stage`]).
        let run = self.api(&format!("repos/{}/actions/runs/{id}", self.repository))?;
        if let Stage::Pending(status) = Stage::of(&run) {
            anyhow::bail!("run {id} is {status}, not completed");
        }
        let (workflow, _) = self
            .accepted(&run)?
            .with_context(|| format!("run {id} isn't this repository's own Projections workflow"))?;
        anyhow::ensure!(signed.contains(&workflow), "run {id}'s attestation names another workflow");
        Ok(Origin {
            repository: self.repository.clone(),
            run: id,
            workflow: Some(workflow),
            authentication: Some("attestation"),
        })
    }
}

/// Why a run's workflow file was accepted: the configuration named it
/// (`ciWorkflows`, `--ci-workflow`), or, with none named, its file on the
/// default branch uses the Projections Action.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Basis {
    Configured,
    UsesAction,
}

impl Basis {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Configured => "configured",
            Self::UsesAction => "uses-action",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "configured" => Some(Self::Configured),
            "uses-action" => Some(Self::UsesAction),
            _ => None,
        }
    }
}

/// Why a run that ran a workflow file using the Projections Action, at the
/// commit it ran for, wasn't counted as the Projections workflow.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Unrecognized {
    /// With no workflows configured: the file isn't on the default branch.
    NotOnDefaultBranch,
    /// With no workflows configured: the file on the default branch doesn't
    /// use the Action (it's added on a branch not merged yet, say).
    WithoutActionOnDefaultBranch,
    /// `ciWorkflows` or `--ci-workflow` names other workflow files.
    NotNamed,
}

impl Unrecognized {
    /// The reason, from whether workflows are `configured` and what the run's
    /// file is on the default branch (`None` when it wasn't read there);
    /// `None` when neither explains it.
    pub fn of(configured: bool, default_branch: Option<OnDefaultBranch>) -> Option<Self> {
        if configured {
            return Some(Self::NotNamed);
        }
        if default_branch == Some(OnDefaultBranch::Absent) {
            return Some(Self::NotOnDefaultBranch);
        }
        if default_branch == Some(OnDefaultBranch::WithoutAction) {
            return Some(Self::WithoutActionOnDefaultBranch);
        }
        None
    }

    /// Says run `id` of `workflow` ran for the commit, why it wasn't counted
    /// and what would count it.
    pub fn explain(self, id: u64, workflow: &str) -> String {
        let name = workflow.rsplit('/').next().unwrap_or(workflow);
        let (why, remedy) = match self {
            Self::NotOnDefaultBranch => (
                "that workflow file isn't on the repository's default branch",
                format!("merge it to the default branch, or name it with `--ci-workflow {name}`"),
            ),
            Self::WithoutActionOnDefaultBranch => (
                "that workflow file doesn't use `githubnext/projections` on the repository's default branch",
                format!("merge its change to the default branch, or name it with `--ci-workflow {name}`"),
            ),
            Self::NotNamed => (
                "the configured workflows (`ciWorkflows` or `--ci-workflow`) don't name it",
                format!("name it in `ciWorkflows` or with `--ci-workflow {name}`"),
            ),
        };
        format!("run {id} of `{workflow}` ran for it, but {why}, so `--ci` doesn't count it as the Projections workflow: {remedy}")
    }
}

/// Why no run published a commit's artifact, from what looking found: whether
/// any run of the Projections workflow `ran` for it, those still `pending` and
/// the completed ones that published none (`unpublished`). A run still to come
/// may yet publish it, so that's said first.
fn absent(ran: bool, pending: &[String], unpublished: &[String]) -> String {
    if !ran {
        return NOT_RUN.to_owned();
    }
    if !pending.is_empty() {
        return format!("{}, so it may not be produced yet", pending.join(", "));
    }
    if !unpublished.is_empty() {
        return format!("{} without publishing it", unpublished.join(", "));
    }
    "no run of the Projections workflow published it".to_owned()
}

/// Whether a workflow file's `text` runs the Projections Action.
fn uses_action(text: &str) -> bool {
    let action = regex::Regex::new(r#"(?m)^\s*(?:-\s+)?uses:\s*["']?githubnext/projections@"#).expect("pattern");
    action.is_match(text)
}

/// Whether a failed `gh api` call was GitHub's 404: what it answers for a file
/// absent on the branch it reads.
fn not_found(error: &anyhow::Error) -> bool {
    error
        .chain()
        .find_map(|cause| cause.downcast_ref::<ProcessFailure>())
        .is_some_and(|failure| !failure.timed_out() && failure.stderr().contains("(HTTP 404)"))
}

/// The commit a downloaded artifact's run projected, as its manifest names
/// it; `None` for an earlier version's comparison, which names its head.
fn projected(directory: &Path) -> Option<String> {
    let manifest = super::manifest(directory).ok()?;
    let subject = &manifest["subject"];
    subject["revision"]
        .as_str()
        .or_else(|| subject["head"].as_str().filter(|_| subject["mergeBase"].is_string()))
        .map(str::to_owned)
}

/// Whether `workflows` (paths or file names) names the workflow file `workflow`.
pub fn names(workflows: &[String], workflow: &str) -> bool {
    workflows
        .iter()
        .any(|named| named == workflow || workflow.rsplit('/').next() == Some(named.as_str()))
}

/// The workflow file of `run` when it ran in `repository` for one of the
/// Action's events, with this repository (not a fork) as its head.
pub fn candidate(run: &Value, repository: &str) -> Option<String> {
    let same = |field: &str| {
        run[field]["full_name"]
            .as_str()
            .is_some_and(|name| name.eq_ignore_ascii_case(repository))
    };
    if !same("repository") || !same("head_repository") || !EVENTS.contains(&run["event"].as_str()?) {
        return None;
    }
    let path = run["path"].as_str()?;
    let path = path.split_once('@').map_or(path, |(path, _)| path);
    let workflow = regex::Regex::new(r"^\.github/workflows/[A-Za-z0-9._-]+\.ya?ml$").expect("pattern");
    workflow.is_match(path).then(|| path.to_owned())
}

/// The workflow file an attestation's signing certificate names, when it was
/// signed by run `id` of the repository at `prefix` for one of the Action's
/// events.
fn signed_workflow(certificate: &Value, prefix: &str, id: u64) -> Option<String> {
    let text = |field: &str| certificate[field].as_str().unwrap_or_default();
    if text("sourceRepositoryURI").to_ascii_lowercase() != prefix || !EVENTS.contains(&text("githubWorkflowTrigger")) {
        return None;
    }
    let invocation = text("runInvocationURI");
    let run = invocation
        .get(..prefix.len())
        .filter(|start| start.eq_ignore_ascii_case(prefix))
        .and_then(|_| invocation[prefix.len()..].strip_prefix("/actions/runs/"))?;
    let run = run.split_once("/attempts/").map_or(run, |(run, _)| run);
    if run.parse::<u64>().ok()? != id {
        return None;
    }
    let config = text("buildConfigURI");
    let workflow = config
        .get(..prefix.len())
        .filter(|start| start.eq_ignore_ascii_case(prefix))
        .and_then(|_| config[prefix.len()..].strip_prefix('/'))?;
    Some(workflow.split_once('@').map_or(workflow, |(path, _)| path).to_owned())
}

#[cfg(test)]
mod tests;
