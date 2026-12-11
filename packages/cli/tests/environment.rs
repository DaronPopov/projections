//! The declared environment: prepare steps in the working tree and in
//! workspaces, workspace strategies, and borrowed dependencies.

#![cfg(unix)]

use projections_cli::{environment, runtime::Runner, workspaces::Strategy};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::Ordering,
    time::{Duration, Instant},
};

fn git(root: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "commit.gpgsign=false",
            "-c",
            "user.name=Environment",
            "-c",
            "user.email=environment@example.invalid",
        ])
        .args(args)
        .current_dir(root)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    String::from_utf8(output.stdout).unwrap().trim().into()
}

fn commit(root: &Path) -> String {
    git(root, &["add", "--all"]);
    git(root, &["commit", "--quiet", "-m", "change"]);
    git(root, &["rev-parse", "HEAD"])
}

const EXTRACTION: &str =
    r#"{"protocolVersion":0,"schema":"graph/v0","entities":[{"id":"one","kind":"item","label":"one"}],"relationships":[]}"#;

/// A repository whose `probe` extractor saves its request to `$PROBE` and
/// records which dependencies it found, with an environment whose `install`
/// step "installs" `deps/` from `deps.lock`.
struct Repository {
    root: tempfile::TempDir,
    cache: tempfile::TempDir,
    requests: tempfile::TempDir,
}

impl Repository {
    fn new(install: &str, environment: bool) -> Self {
        let root = tempfile::tempdir().unwrap();
        git(root.path(), &["init", "--template=", "--quiet"]);
        fs::write(root.path().join(".gitignore"), "deps/\n").unwrap();
        fs::write(root.path().join("deps.lock"), "one").unwrap();
        fs::write(root.path().join("package-lock.json"), "{}").unwrap();
        fs::write(root.path().join("src.txt"), "first").unwrap();
        fs::create_dir_all(root.path().join(".projections")).unwrap();
        fs::write(
            root.path().join(".projections/probe.json"),
            serde_json::to_vec(&json!({"id":"probe","renderer":"graph",
                "extractor":{"command":["/bin/sh","-c",format!("cat > \"$PROBE\"; printf '%s' '{EXTRACTION}'")]},
                "execution":{"environment":["PROBE"]}}))
            .unwrap(),
        )
        .unwrap();
        if environment {
            fs::write(
                root.path().join(".projections/environment.json"),
                serde_json::to_vec(&json!({"format":"projections.environment","version":0,
                    "prepare":[{"id":"install","run":["/bin/sh","-c",install],"key":["deps.lock"]}]}))
                .unwrap(),
            )
            .unwrap();
        }
        commit(root.path());
        Self {
            root,
            cache: tempfile::tempdir().unwrap(),
            requests: tempfile::tempdir().unwrap(),
        }
    }

    fn path(&self) -> &Path {
        self.root.path()
    }

    fn runner(&self, trust: bool) -> Runner {
        Runner::new(self.path().into(), trust)
            .with_executable(env!("CARGO_BIN_EXE_projections"))
            .with_cache_base(self.cache.path())
            .with_variables(BTreeMap::from([(
                "PROBE".to_owned(),
                self.requests.path().join("request.json").to_string_lossy().into_owned(),
            )]))
    }

    fn request(&self) -> Value {
        serde_json::from_slice(&fs::read(self.requests.path().join("request.json")).unwrap()).unwrap()
    }
}

const INSTALL: &str = "mkdir -p deps && cat deps.lock > deps/installed && echo run >> deps/runs";

fn runs(directory: &Path) -> usize {
    fs::read_to_string(directory.join("deps/runs"))
        .map(|text| text.lines().count())
        .unwrap_or(0)
}

#[test]
fn prepare_runs_in_the_working_tree_on_demand_only_when_its_key_changes() {
    let repository = Repository::new(INSTALL, true);
    let options = environment::Options::default();
    // Untrusted: refused, naming the environment.
    let error = repository.runner(false).prepare_environment(None, &options).unwrap_err();
    assert!(format!("{error:#}").contains("--trust"), "{error:#}");
    let runner = repository.runner(true);
    let report = runner.prepare_environment(None, &options).unwrap();
    assert_eq!(report["target"], "working-tree");
    assert_eq!(report["steps"][0]["status"], "succeeded");
    assert_eq!(runs(repository.path()), 1);
    // Unchanged key: nothing runs.
    let report = runner.prepare_environment(None, &options).unwrap();
    assert_eq!(report["steps"][0]["status"], "current");
    assert_eq!(runs(repository.path()), 1);
    // The doctor's view.
    let doctor = runner.environment_report().unwrap();
    assert_eq!(doctor["declared"], ".projections/environment.json");
    assert_eq!(doctor["prepare"][0]["state"], "current");
    // A changed key (even uncommitted) reruns it; so does --force.
    fs::write(repository.path().join("deps.lock"), "two").unwrap();
    assert_eq!(runner.environment_report().unwrap()["prepare"][0]["state"], "stale");
    runner.prepare_environment(None, &options).unwrap();
    assert_eq!(runs(repository.path()), 2);
    assert_eq!(fs::read_to_string(repository.path().join("deps/installed")).unwrap(), "two");
    runner
        .prepare_environment(
            None,
            &environment::Options {
                force: true,
                steps: vec!["install".into()],
            },
        )
        .unwrap();
    assert_eq!(runs(repository.path()), 3);
    assert!(
        runner
            .prepare_environment(
                None,
                &environment::Options {
                    force: false,
                    steps: vec!["missing".into()],
                },
            )
            .is_err()
    );
}

#[test]
fn without_trust_a_workspace_extracts_without_its_prepare_steps_and_says_so() {
    // The extractor reads a file only the prepare step writes: Git ignores it, so no revision has it.
    let root = tempfile::tempdir().unwrap();
    let cache = tempfile::tempdir().unwrap();
    let path = root.path();
    git(path, &["init", "--template=", "--quiet"]);
    fs::write(path.join(".gitignore"), "cargo-metadata.json\n").unwrap();
    fs::copy(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../extractors/cargo-dependencies/tests/fixtures/cargo-metadata.json"),
        path.join("metadata.source.json"),
    )
    .unwrap();
    fs::create_dir_all(path.join(".projections")).unwrap();
    fs::write(
        path.join(".projections/cargo.json"),
        serde_json::to_vec(&json!({"id":"cargo","renderer":"dependencies","extractor":"cargo-dependencies",
            "inputs":{"metadataPath":"cargo-metadata.json"}}))
        .unwrap(),
    )
    .unwrap();
    // The same, running none of the environment's steps.
    fs::write(
        path.join(".projections/none.json"),
        serde_json::to_vec(&json!({"id":"none","renderer":"dependencies","extractor":"cargo-dependencies",
            "inputs":{"metadataPath":"cargo-metadata.json"},"execution":{"prepare":[]}}))
        .unwrap(),
    )
    .unwrap();
    // The same, declaring the file as a build output.
    fs::write(
        path.join(".projections/built.json"),
        serde_json::to_vec(&json!({"id":"built","renderer":"dependencies","extractor":"cargo-dependencies",
            "inputs":{"metadataPath":"cargo-metadata.json"},"execution":{"buildOutputs":["cargo-metadata.json"]}}))
        .unwrap(),
    )
    .unwrap();
    fs::write(
        path.join(".projections/environment.json"),
        serde_json::to_vec(&json!({"format":"projections.environment","version":0,"prepare":[
            {"id":"metadata","run":["/bin/sh","-c","cp metadata.source.json cargo-metadata.json"],"key":["metadata.source.json"]}]}))
        .unwrap(),
    )
    .unwrap();
    let absent = commit(path);
    // Then committed, as a placeholder the step replaces, which the extractor can't read.
    fs::write(path.join(".gitignore"), "").unwrap();
    fs::write(path.join("cargo-metadata.json"), "not generated yet").unwrap();
    let placeholder = commit(path);
    fs::write(path.join("README.md"), "later").unwrap();
    commit(path);
    let runner = |trust: bool| {
        Runner::new(path.into(), trust)
            .with_executable(env!("CARGO_BIN_EXE_projections"))
            .with_cache_base(cache.path())
            .with_workspace(Some(Strategy::Worktree))
    };
    let skipped = "the prepare step metadata in .projections/environment.json didn't run";
    // Untrusted, the step doesn't run: an extraction is approximate, saying so, and a failure says so before the
    // extractor's own words.
    let document = runner(false).show("cargo", &absent, None).unwrap();
    let execution = &document["provenance"]["execution"];
    assert_eq!(execution["fidelity"], "approximate");
    let limitations = document["provenance"]["limitations"].as_array().unwrap();
    assert!(
        limitations.iter().any(|limitation| limitation.as_str().unwrap().contains(skipped)),
        "{limitations:?}"
    );
    let error = format!("{:#}", runner(false).show("cargo", &placeholder, None).unwrap_err());
    assert!(error.contains(skipped) && error.contains("Rerun with --trust"), "{error}");
    // One that runs none skips none: its result is exact, saying nothing of them.
    let document = runner(false).show("none", &absent, None).unwrap();
    assert_eq!(document["provenance"]["execution"]["fidelity"], "exact");
    assert!(
        !document["provenance"]["limitations"].to_string().contains("prepare step"),
        "{document}"
    );
    let error = format!("{:#}", runner(false).show("built", &absent, None).unwrap_err());
    assert!(error.contains(skipped) && error.contains("Build outputs unavailable"), "{error}");
    // Trusted, it runs and the extraction is exact.
    let document = runner(true).show("cargo", &placeholder, None).unwrap();
    assert_eq!(document["provenance"]["execution"]["fidelity"], "exact");
    assert_eq!(document["provenance"]["execution"]["prepared"][0]["id"], "metadata");
    assert_eq!(document["extraction"]["entities"].as_array().unwrap().len(), 2);
    // A result cached before the step was declared (here, by the working tree's definitions, which don't declare it
    // yet) isn't reused once it is: this run skips the step.
    let environment = fs::read(path.join(".projections/environment.json")).unwrap();
    fs::remove_file(path.join(".projections/environment.json")).unwrap();
    let document = runner(false).show("cargo", &absent, Some("working-tree")).unwrap();
    assert_eq!(document["provenance"]["execution"]["fidelity"], "exact");
    fs::write(path.join(".projections/environment.json"), environment).unwrap();
    let document = runner(false).show("cargo", &absent, Some("working-tree")).unwrap();
    assert_eq!(document["provenance"]["execution"]["fidelity"], "approximate");
}

/// A repository whose first two commits predate its environment, as a repository adopting Projections has: its third
/// adds the environment, whose `metadata` step writes the cargo metadata a `cargo-dependencies` proposal reads over the
/// committed placeholder it can't read (keyed on a file every commit changes, as the workspace puts the placeholder
/// back), and records each run in `ran`, outside the repository; and a `probe` projection
/// whose command records each run in `probed`. Returns the commits.
fn proposal_repository(path: &Path, ran: &Path, probed: &Path) -> [String; 3] {
    git(path, &["init", "--template=", "--quiet"]);
    fs::write(path.join("cargo-metadata.json"), "not generated yet").unwrap();
    fs::copy(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../extractors/cargo-dependencies/tests/fixtures/cargo-metadata.json"),
        path.join("metadata.source.json"),
    )
    .unwrap();
    fs::write(path.join("README.md"), "first").unwrap();
    let first = commit(path);
    fs::write(path.join("README.md"), "second").unwrap();
    let second = commit(path);
    fs::write(path.join("README.md"), "third").unwrap();
    fs::create_dir_all(path.join(".projections")).unwrap();
    let step = format!("cp metadata.source.json cargo-metadata.json && echo run >> '{}'", ran.display());
    fs::write(
        path.join(".projections/environment.json"),
        serde_json::to_vec(&json!({"format":"projections.environment","version":0,"prepare":[
            {"id":"metadata","run":["/bin/sh","-c",step],"key":["README.md"]}]}))
        .unwrap(),
    )
    .unwrap();
    let command = format!("echo run >> '{}'; printf '%s' '{EXTRACTION}'", probed.display());
    fs::write(
        path.join(".projections/probe.json"),
        serde_json::to_vec(&json!({"id":"probe","renderer":"graph","extractor":{"command":["/bin/sh","-c",command]}})).unwrap(),
    )
    .unwrap();
    let third = commit(path);
    [first, second, third]
}

/// The definition `projections explore` proposes, which no revision defines.
fn cargo_proposal() -> Value {
    json!({"id":"cargo","renderer":"dependencies","extractor":"cargo-dependencies","inputs":{"metadataPath":"cargo-metadata.json"}})
}

/// Sweeps `projections` over the last commits of the repository at `root` (its two changes), with the cargo proposal
/// as a trial, in worktree workspaces cached in `cache`: the rows and the cells.
fn sweep_proposal(root: &Path, cache: &Path, trust: bool, projections: &[&str]) -> (Vec<Value>, Vec<Value>) {
    let runner = Runner::new(root.into(), trust)
        .with_executable(env!("CARGO_BIN_EXE_projections"))
        .with_cache_base(cache)
        .with_workspace(Some(Strategy::Worktree))
        .with_trials(vec![cargo_proposal()])
        .unwrap();
    let changes = projections_cli::sweep::changes(&runner, root, 20, None).unwrap();
    assert_eq!(changes.len(), 2);
    let rows = std::sync::Mutex::new(Vec::new());
    let cells = std::sync::Mutex::new(Vec::new());
    projections_cli::sweep::run(
        &runner,
        projections_cli::sweep::Request {
            projections: projections.iter().map(|&id| id.to_owned()).collect(),
            changes,
            cache: &projections_cli::sweep::Cache::default(),
            concurrency: 1,
            stop_early: false,
            reuse: None,
            sampling: None,
        },
        &|row| rows.lock().unwrap().push(row),
        &|cell| cells.lock().unwrap().push(cell.value),
    )
    .unwrap();
    (rows.into_inner().unwrap(), cells.into_inner().unwrap())
}

#[test]
fn an_untrusted_sweep_runs_no_repository_code_and_skips_what_needs_it() {
    let root = tempfile::tempdir().unwrap();
    let cache = tempfile::tempdir().unwrap();
    let records = tempfile::tempdir().unwrap();
    let (ran, probed) = (records.path().join("ran"), records.path().join("probed"));
    let [first, second, _] = proposal_repository(root.path(), &ran, &probed);
    let sweep = |trust: bool| sweep_proposal(root.path(), cache.path(), trust, &["cargo", "probe"]);
    // Untrusted, neither a prepare step nor an extractor command runs: the proposal whose prepare steps run
    // repository code is skipped, as the projection whose extractor runs it is, each saying to pass --trust.
    let (rows, cells) = sweep(false);
    assert!(!ran.exists() && !probed.exists(), "repository code ran without --trust");
    assert!(cells.is_empty(), "{cells:?}");
    let row = |id: &str| rows.iter().find(|row| row["projection"] == id).cloned().unwrap();
    let cargo = row("cargo");
    assert_eq!(
        (&cargo["status"], &cargo["prepares"]),
        (&json!("trust"), &json!(["metadata"])),
        "{cargo}"
    );
    let error = cargo["error"].as_str().unwrap();
    assert!(error.contains("prepare steps (metadata)") && error.contains("--trust"), "{error}");
    assert_eq!(row("probe")["status"], "trust");
    // Trusted, both run, the proposal with the working tree's prepare steps on commits that predate them.
    let (rows, cells) = sweep(true);
    assert!(rows.iter().all(|row| row["status"] == "ready"), "{rows:?}");
    let predating = cells
        .iter()
        .find(|cell| cell["projection"] == "cargo" && cell["before"] == first.as_str() && cell["after"] == second.as_str())
        .unwrap();
    assert_eq!(predating["status"], "unchanged", "{predating}");
    assert!(ran.exists() && probed.exists());
}

#[test]
fn a_trusted_sweep_prepares_the_clean_head_for_a_proposal_as_for_every_other_commit() {
    let root = tempfile::tempdir().unwrap();
    let cache = tempfile::tempdir().unwrap();
    let records = tempfile::tempdir().unwrap();
    let ran = records.path().join("ran");
    let [_, second, third] = proposal_repository(root.path(), &ran, &records.path().join("probed"));
    // The checkout is clean at its HEAD, and nobody prepared it: its cargo metadata is still the committed placeholder.
    assert_eq!(git(root.path(), &["status", "--porcelain"]), "");
    let (rows, cells) = sweep_proposal(root.path(), cache.path(), true, &["cargo"]);
    assert!(rows.iter().all(|row| row["status"] == "ready"), "{rows:?}");
    // HEAD isn't read in place from the unprepared checkout, which would fail: its workspace is prepared, as every
    // other commit's is.
    let head = cells
        .iter()
        .find(|cell| cell["before"] == second.as_str() && cell["after"] == third.as_str())
        .unwrap();
    assert_eq!(head["status"], "unchanged", "{head}");
    assert_eq!(
        fs::read_to_string(&ran).unwrap().lines().count(),
        3,
        "each revision is prepared once"
    );
    // The checkout itself is left as it was.
    assert_eq!(git(root.path(), &["status", "--porcelain"]), "");
}

#[test]
fn a_clean_head_whose_working_tree_is_prepared_is_read_in_place() {
    let repository = Repository::new(INSTALL, true);
    let path = repository.path();
    // An earlier step the probe doesn't select, which never runs: only the steps a definition selects need be current.
    fs::write(
        path.join(".projections/environment.json"),
        serde_json::to_vec(&json!({"format":"projections.environment","version":0,"prepare":[
            {"id":"other","run":["/bin/sh","-c","exit 1"],"key":["src.txt"]},
            {"id":"install","run":["/bin/sh","-c",INSTALL],"key":["deps.lock"]}]}))
        .unwrap(),
    )
    .unwrap();
    let mut probe: Value = serde_json::from_slice(&fs::read(path.join(".projections/probe.json")).unwrap()).unwrap();
    probe["execution"]["prepare"] = json!(["install"]);
    fs::write(path.join(".projections/probe.json"), serde_json::to_vec(&probe).unwrap()).unwrap();
    commit(path);
    let runner = repository.runner(true);
    let install = environment::Options {
        force: false,
        steps: vec!["install".into()],
    };
    runner.prepare_environment(None, &install).unwrap();
    let document = runner.show("probe", "HEAD", None).unwrap();
    assert_eq!(document["provenance"]["execution"]["source"], "local-in-place", "{document}");
    assert_eq!(runs(path), 1, "prepared once, in the working tree");
    // Another worktree of the repository, clean at the same commit, holds nothing the first one prepared.
    let linked = tempfile::tempdir().unwrap();
    let worktree = linked.path().join("linked");
    git(
        path,
        &["worktree", "add", "--quiet", "--detach", &worktree.to_string_lossy(), "HEAD"],
    );
    let document = Runner::new(worktree.clone(), true)
        .with_executable(env!("CARGO_BIN_EXE_projections"))
        .with_cache_base(repository.cache.path())
        .with_workspace(Some(Strategy::Worktree))
        .with_variables(BTreeMap::from([(
            "PROBE".to_owned(),
            repository.requests.path().join("request.json").to_string_lossy().into_owned(),
        )]))
        .show("probe", "HEAD", None)
        .unwrap();
    let execution = &document["provenance"]["execution"];
    assert_eq!(
        (&execution["source"], &execution["prepared"][0]["id"]),
        (&json!("local-workspace"), &json!("install")),
        "{execution}"
    );
    assert_eq!(runs(&worktree), 0, "nothing ran in the linked worktree");
}

#[test]
fn a_symbolic_link_keys_a_step_alike_in_the_checkout_and_its_commit() {
    let repository = Repository::new(INSTALL, false);
    let path = repository.path();
    // Key files reached through links, to a file and to a directory, which a commit stores as their target paths.
    fs::create_dir_all(path.join("locks")).unwrap();
    fs::write(path.join("locks/deps.lock"), "one").unwrap();
    std::os::unix::fs::symlink("locks/deps.lock", path.join("linked.lock")).unwrap();
    std::os::unix::fs::symlink("locks", path.join("linked")).unwrap();
    fs::write(
        path.join(".projections/environment.json"),
        serde_json::to_vec(&json!({"format":"projections.environment","version":0,"prepare":[
            {"id":"install","run":["/bin/sh","-c",INSTALL],"key":["deps.lock","linked.lock","linked"]}]}))
        .unwrap(),
    )
    .unwrap();
    commit(path);
    let runner = repository.runner(true);
    runner.prepare_environment(None, &environment::Options::default()).unwrap();
    // Prepared in the working tree with the commit's keys, its clean HEAD is read in place.
    let document = runner.show("probe", "HEAD", None).unwrap();
    assert_eq!(document["provenance"]["execution"]["source"], "local-in-place", "{document}");
}

#[test]
fn a_proposal_runs_the_working_trees_prepare_steps_on_commits_that_predate_them() {
    let root = tempfile::tempdir().unwrap();
    let cache = tempfile::tempdir().unwrap();
    let records = tempfile::tempdir().unwrap();
    let ran = records.path().join("ran");
    let [first, second, _] = proposal_repository(root.path(), &ran, &records.path().join("probed"));
    let runner = Runner::new(root.path().into(), true)
        .with_executable(env!("CARGO_BIN_EXE_projections"))
        .with_cache_base(cache.path())
        .with_workspace(Some(Strategy::Worktree))
        .with_trials(vec![cargo_proposal()])
        .unwrap();
    // Neither commit declares the environment, but the proposal is the working tree's, as an adopted definition not
    // yet committed is: it runs the steps explore said it would.
    let (compared, _) = runner.compare_by_default("cargo", &first, &second).unwrap();
    for side in ["before", "after"] {
        let execution = &compared.document[side]["provenance"]["execution"];
        assert_eq!(execution["prepared"][0]["id"], "metadata", "{side}: {execution}");
        assert_eq!(execution["fidelity"], "exact", "{side}: {execution}");
        assert_eq!(
            compared.document[side]["extraction"]["entities"].as_array().unwrap().len(),
            2,
            "{side}"
        );
    }
    assert!(ran.exists());
    let document = runner.show_by_default("cargo", &first, None).unwrap().0;
    assert_eq!(document["provenance"]["execution"]["prepared"][0]["id"], "metadata");
    // So does the upstream extraction of a proposal that composes one, which runs as `composed.crates`.
    let request = records.path().join("request.json");
    let composed = json!({"id":"composed","renderer":"graph","extractor":{
        "command":["/bin/sh","-c",format!("cat > '{}'; printf '%s' '{EXTRACTION}'", request.display())],"access":"files",
        "upstream":{"crates":{"extractor":"cargo-dependencies","inputs":{"metadataPath":"cargo-metadata.json"}}}}});
    // In fresh workspaces, which hold nothing an earlier step made.
    let fresh = tempfile::tempdir().unwrap();
    let runner = runner
        .with_cache_base(fresh.path())
        .with_trials(vec![cargo_proposal(), composed])
        .unwrap();
    runner.show_by_default("composed", &first, None).unwrap();
    let request: Value = serde_json::from_slice(&fs::read(&request).unwrap()).unwrap();
    assert_eq!(request["upstream"]["crates"]["entities"].as_array().unwrap().len(), 2, "{request}");
}

#[test]
fn a_step_after_one_that_runs_runs_again_whatever_its_own_key() {
    // `install` writes `deps/` afresh from the lockfile; `amend` adds to what it installed, as a step adding a package
    // explore asks for does. Its own key never changes.
    let repository = Repository::new(INSTALL, true);
    fs::write(
        repository.path().join(".projections/environment.json"),
        serde_json::to_vec(&json!({"format":"projections.environment","version":0,"prepare":[
            {"id":"install","run":["/bin/sh","-c",INSTALL],"key":["deps.lock"]},
            {"id":"amend","run":["/bin/sh","-c","echo ' amended' >> deps/installed"],"key":["package-lock.json"]}]}))
        .unwrap(),
    )
    .unwrap();
    let first = commit(repository.path());
    fs::write(repository.path().join("deps.lock"), "two").unwrap();
    let second = commit(repository.path());
    let statuses = |report: &Value| -> Vec<String> {
        report["steps"]
            .as_array()
            .unwrap()
            .iter()
            .map(|step| step["status"].as_str().unwrap().to_owned())
            .collect()
    };
    // Each revision in the same reused workspace: the second's lockfile reruns `install`, which undoes `amend`, so
    // `amend` runs again too.
    let runner = repository.runner(true).with_workspace(Some(Strategy::Worktree));
    let options = environment::Options::default();
    let report = runner.prepare_environment(Some(&first), &options).unwrap();
    let root = PathBuf::from(report["root"].as_str().unwrap());
    assert_eq!(fs::read_to_string(root.join("deps/installed")).unwrap(), "one amended\n");
    let report = runner.prepare_environment(Some(&second), &options).unwrap();
    assert_eq!(statuses(&report), ["succeeded", "succeeded"]);
    assert_eq!(PathBuf::from(report["root"].as_str().unwrap()), root);
    assert_eq!(fs::read_to_string(root.join("deps/installed")).unwrap(), "two amended\n");
    let report = runner.prepare_environment(Some(&second), &options).unwrap();
    assert_eq!(statuses(&report), ["current", "current"]);
    // The working tree, and the doctor's view of it: a step after one that is due is due too, saying why.
    let runner = repository.runner(true);
    runner.prepare_environment(None, &options).unwrap();
    fs::write(repository.path().join("deps.lock"), "three").unwrap();
    let doctor = runner.environment_report().unwrap();
    assert_eq!(doctor["prepare"][0]["state"], "stale");
    assert_eq!(doctor["prepare"][1]["state"], "stale");
    assert_eq!(doctor["prepare"][1]["after"], "install");
    // A preparation that stops after `install` (here, one that selects only it; cancelled, it would stop the same
    // way) leaves `amend` due: the next one runs it, though nothing has changed since.
    let only = environment::Options {
        force: false,
        steps: vec!["install".into()],
    };
    runner.prepare_environment(None, &only).unwrap();
    assert_eq!(fs::read_to_string(repository.path().join("deps/installed")).unwrap(), "three");
    let doctor = runner.environment_report().unwrap();
    assert_eq!(doctor["prepare"][0]["state"], "current");
    assert_eq!(doctor["prepare"][1]["state"], "stale");
    assert_eq!(doctor["prepare"][1]["after"], "install");
    let report = runner.prepare_environment(None, &options).unwrap();
    assert_eq!(statuses(&report), ["current", "succeeded"]);
    assert_eq!(
        fs::read_to_string(repository.path().join("deps/installed")).unwrap(),
        "three amended\n"
    );
    assert_eq!(runner.environment_report().unwrap()["prepare"][1]["state"], "current");
}

#[test]
fn a_definition_runs_only_the_prepare_steps_it_needs() {
    // `install` installs; `broken` fails, as a step the projection doesn't need may on an old revision.
    let repository = Repository::new(INSTALL, true);
    let path = repository.path();
    fs::write(
        path.join(".projections/environment.json"),
        serde_json::to_vec(&json!({"format":"projections.environment","version":0,"prepare":[
            {"id":"install","run":["/bin/sh","-c",INSTALL],"key":["deps.lock"]},
            {"id":"broken","run":["/bin/sh","-c","echo broken >&2; exit 3"],"key":["deps.lock"]}]}))
        .unwrap(),
    )
    .unwrap();
    let mut probe: Value = serde_json::from_slice(&fs::read(path.join(".projections/probe.json")).unwrap()).unwrap();
    let define = |probe: &Value| fs::write(path.join(".projections/probe.json"), serde_json::to_vec(probe).unwrap()).unwrap();
    let first = commit(path);
    fs::write(path.join("src.txt"), "second").unwrap();
    commit(path);
    let runner = |trust: bool| repository.runner(trust).with_workspace(Some(Strategy::Worktree));
    let show = |trust: bool| runner(trust).show("probe", &first, Some("working-tree"));
    // Every step, by default: the broken one fails the extraction.
    let error = format!("{:#}", show(true).unwrap_err());
    assert!(error.contains("Prepare step broken"), "{error}");
    // Only those execution.prepare names, in the environment's order.
    probe["execution"]["prepare"] = json!(["install"]);
    define(&probe);
    let document = show(true).unwrap();
    let execution = &document["provenance"]["execution"];
    assert_eq!(
        execution["prepared"],
        json!([{"id": "install", "key": execution["prepared"][0]["key"]}])
    );
    assert_eq!(runs(Path::new(repository.request()["repository"]["root"].as_str().unwrap())), 1);
    // None: nothing runs.
    probe["execution"]["prepare"] = json!([]);
    define(&probe);
    let document = show(true).unwrap();
    assert_eq!(document["provenance"]["execution"]["prepared"], Value::Null);
    // An extractor that only reads files runs in a copy of the commit, with nothing prepared, whatever the environment.
    probe["execution"] = json!({"environment": ["PROBE"]});
    probe["extractor"]["access"] = json!("files");
    define(&probe);
    let document = show(true).unwrap();
    let execution = &document["provenance"]["execution"];
    assert_eq!(execution["source"], "local-materialized", "{execution}");
    assert_eq!(execution["prepared"], Value::Null);
    let request = repository.request();
    assert_eq!(request["repository"]["mode"], "materialized");
    assert!(request["repository"].get("checkout").is_none(), "{request}");
    let limitations = document["provenance"]["limitations"].as_array().unwrap();
    assert!(
        limitations
            .iter()
            .any(|limitation| limitation.as_str().unwrap().contains("access: files")),
        "{limitations:?}"
    );
    // An upstream built-in that reads a checkout runs the steps the definition names: none, so the broken one doesn't
    // fail it; and every one when it names none.
    probe["extractor"]["upstream"] = json!({"crates": {"extractor": "cargo-dependencies"}});
    probe["execution"]["prepare"] = json!([]);
    define(&probe);
    show(true).unwrap();
    probe["execution"] = json!({"environment": ["PROBE"]});
    define(&probe);
    let error = format!("{:#}", show(true).unwrap_err());
    assert!(error.contains("Prepare step broken"), "{error}");
}

#[test]
fn a_command_built_on_an_approximate_upstream_is_approximate_and_never_reused() {
    // No environment: an upstream that reads a checkout borrows the working tree's dependencies, whose lockfile now
    // differs from the commit's, so it is approximate.
    let repository = Repository::new(INSTALL, false);
    let path = repository.path();
    let mut probe: Value = serde_json::from_slice(&fs::read(path.join(".projections/probe.json")).unwrap()).unwrap();
    probe["extractor"]["access"] = json!("files");
    probe["extractor"]["upstream"] = json!({"crates": {"extractor": "cargo-dependencies"}});
    fs::write(path.join(".projections/probe.json"), serde_json::to_vec(&probe).unwrap()).unwrap();
    let first = commit(path);
    fs::write(path.join("src.txt"), "second").unwrap();
    commit(path);
    // Cargo's lockfile: a package-lock.json can't pin what `cargo-dependencies` reads.
    fs::write(path.join("Cargo.lock"), "# changed").unwrap();
    let runner = repository.runner(true).with_workspace(Some(Strategy::Worktree));
    let document = runner.show("probe", &first, None).unwrap();
    assert_eq!(document["provenance"]["execution"]["fidelity"], "approximate", "{document}");
    let limitations = document["provenance"]["limitations"].to_string();
    assert!(
        limitations.contains("an upstream extraction it builds on is approximate"),
        "{limitations}"
    );
    // Not reused: the command runs again.
    fs::remove_file(repository.requests.path().join("request.json")).unwrap();
    runner.show("probe", &first, None).unwrap();
    assert!(repository.requests.path().join("request.json").is_file());
}

#[test]
fn a_failing_step_is_named_with_its_log_and_timeouts_and_cancellation_stop_it() {
    let repository = Repository::new("echo installing; echo broken >&2; exit 3", true);
    let runner = repository.runner(true);
    let error = format!(
        "{:#}",
        runner.prepare_environment(None, &environment::Options::default()).unwrap_err()
    );
    assert!(error.contains("Prepare step install"), "{error}");
    assert!(error.contains("broken"), "{error}");
    let log = PathBuf::from(runner.environment_report().unwrap()["prepare"][0]["last"]["log"].as_str().unwrap());
    assert!(fs::read_to_string(log).unwrap().contains("installing"));
    assert_eq!(runner.environment_report().unwrap()["prepare"][0]["state"], "failed");

    // Cancellation stops the step's whole process tree.
    let slow = Repository::new("sleep 30", true);
    let runner = slow.runner(true);
    let cancel = runner.cancel.clone();
    let started = Instant::now();
    let canceller = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(300));
        cancel.store(true, Ordering::SeqCst);
    });
    let error = runner.prepare_environment(None, &environment::Options::default()).unwrap_err();
    canceller.join().unwrap();
    assert!(format!("{error:#}").contains("cancelled"), "{error:#}");
    assert!(started.elapsed() < Duration::from_secs(10));

    // A step's timeout.
    let timed = Repository::new("sleep 30", true);
    let environment_file = timed.path().join(".projections/environment.json");
    let mut declared: Value = serde_json::from_slice(&fs::read(&environment_file).unwrap()).unwrap();
    declared["prepare"][0]["timeoutMs"] = json!(300);
    fs::write(&environment_file, serde_json::to_vec(&declared).unwrap()).unwrap();
    let error = timed
        .runner(true)
        .prepare_environment(None, &environment::Options::default())
        .unwrap_err();
    assert!(format!("{error:#}").contains("Timed out"), "{error:#}");
}

#[test]
fn a_toolchain_on_another_commit_runs_in_a_prepared_reused_worktree() {
    let repository = Repository::new(INSTALL, true);
    let first = git(repository.path(), &["rev-parse", "HEAD"]);
    fs::write(repository.path().join("src.txt"), "second").unwrap();
    let second = commit(repository.path());
    fs::write(repository.path().join("src.txt"), "third").unwrap();
    commit(repository.path());
    let runner = repository.runner(true).with_workspace(Some(Strategy::Worktree));
    let document = runner.show("probe", &first, None).unwrap();
    let execution = &document["provenance"]["execution"];
    assert_eq!(execution["source"], "local-workspace");
    assert_eq!(execution["strategy"], "worktree");
    assert_eq!(execution["fidelity"], "exact");
    assert_eq!(execution["prepared"][0]["id"], "install");
    let request = repository.request();
    assert_eq!(request["repository"]["mode"], "workspace");
    let root = PathBuf::from(request["repository"]["root"].as_str().unwrap());
    assert_eq!(request["repository"]["checkout"], request["repository"]["root"]);
    assert!(root.starts_with(projections_extractor_sdk::canonical(repository.cache.path()).unwrap()));
    assert_eq!(fs::read_to_string(root.join("src.txt")).unwrap(), "first");
    assert_eq!(runs(&root), 1);
    // Another commit with the same lockfile: the same workspace, switched,
    // with its dependencies kept and nothing prepared again.
    runner.show("probe", &second, None).unwrap();
    assert_eq!(PathBuf::from(repository.request()["repository"]["root"].as_str().unwrap()), root);
    assert_eq!(fs::read_to_string(root.join("src.txt")).unwrap(), "second");
    assert_eq!(runs(&root), 1);
    // projections prepare --revision prepares it too, and workspace list shows it.
    let report = runner.prepare_environment(Some(&first), &environment::Options::default()).unwrap();
    assert_eq!(report["steps"][0]["status"], "current");
    let listed = projections_cli::workspaces::list(&runner).unwrap();
    assert_eq!(listed.len(), 1, "{listed:?}");
    assert_eq!(listed[0]["strategy"], "worktree");
    assert_eq!(listed[0]["prepared"][0]["status"], "succeeded");
    // Cleaning removes it and its Git worktree registration.
    assert_eq!(projections_cli::workspaces::clean(&runner).unwrap(), ["worktree-0"]);
    assert!(!root.exists());
    assert!(!git(repository.path(), &["worktree", "list"]).contains("worktree-0"));
}

#[test]
fn stopping_git_in_a_workspace_clears_the_lock_it_held() {
    let repository = Repository::new(INSTALL, true);
    let first = git(repository.path(), &["rev-parse", "HEAD"]);
    // A smudge filter keeps `git checkout` running, holding the index lock, until it's stopped.
    let started = repository.path().join(".git/smudging");
    fs::write(repository.path().join(".gitattributes"), "slow.txt filter=slow\n").unwrap();
    fs::write(repository.path().join("slow.txt"), "slow").unwrap();
    let second = commit(repository.path());
    fs::write(repository.path().join("src.txt"), "third").unwrap();
    commit(repository.path());
    let runner = repository.runner(true).with_workspace(Some(Strategy::Worktree));
    runner.show("probe", &first, None).unwrap();
    let root = PathBuf::from(repository.request()["repository"]["root"].as_str().unwrap());
    let smudge = format!("touch '{}'; sleep 60; cat", started.display());
    git(repository.path(), &["config", "filter.slow.smudge", &smudge]);
    let cancel = runner.cancel.clone();
    let watcher = std::thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(20);
        while !started.exists() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        cancel.store(true, Ordering::SeqCst);
        started.exists()
    });
    let error = runner.show("probe", &second, None).unwrap_err();
    assert!(watcher.join().unwrap(), "the checkout never reached the smudge filter: {error:#}");
    assert!(format!("{error:#}").contains("index lock is cleared"), "{error:#}");
    let lock = git(&root, &["rev-parse", "--path-format=absolute", "--git-path", "index.lock"]);
    assert!(!Path::new(&lock).exists());
    runner.cancel.store(false, Ordering::SeqCst);
    git(repository.path(), &["config", "filter.slow.smudge", "cat"]);
    runner.show("probe", &second, None).unwrap();
    assert_eq!(fs::read_to_string(root.join("slow.txt")).unwrap(), "slow");
}

#[test]
fn a_git_lock_an_interrupted_run_left_in_a_workspace_is_cleared() {
    let repository = Repository::new(INSTALL, true);
    let first = git(repository.path(), &["rev-parse", "HEAD"]);
    fs::write(repository.path().join("src.txt"), "second").unwrap();
    let second = commit(repository.path());
    fs::write(repository.path().join("src.txt"), "third").unwrap();
    commit(repository.path());
    let runner = repository.runner(true).with_workspace(Some(Strategy::Worktree));
    runner.show("probe", &first, None).unwrap();
    let root = PathBuf::from(repository.request()["repository"]["root"].as_str().unwrap());
    // What a `git checkout` killed at its timeout leaves: the worktree's index locked.
    let pointer = fs::read_to_string(root.join(".git")).unwrap();
    let directory = root.join(pointer.trim().strip_prefix("gitdir: ").unwrap());
    let lock = directory.join("index.lock");
    fs::write(&lock, "").unwrap();
    let document = runner.show("probe", &second, None).unwrap();
    assert!(!lock.exists());
    assert_eq!(fs::read_to_string(root.join("src.txt")).unwrap(), "second");
    let limitations = document["provenance"]["limitations"].to_string();
    assert!(limitations.contains("index.lock"), "{limitations}");
}

#[test]
fn a_past_commit_uses_the_environment_of_the_revision_its_definition_comes_from() {
    // The commit has no environment file; the working tree's, not yet committed, has one.
    let repository = Repository::new(INSTALL, false);
    let first = git(repository.path(), &["rev-parse", "HEAD"]);
    fs::write(repository.path().join("src.txt"), "second").unwrap();
    commit(repository.path());
    fs::write(
        repository.path().join(".projections/environment.json"),
        serde_json::to_vec(
            &json!({"format":"projections.environment","version":0,"workspace":{"strategy":"worktree"},
            "prepare":[{"id":"install","run":["/bin/sh","-c",INSTALL],"key":["deps.lock"]}]}),
        )
        .unwrap(),
    )
    .unwrap();
    let runner = repository.runner(true);
    let document = runner.show("probe", &first, Some("working-tree")).unwrap();
    let execution = &document["provenance"]["execution"];
    assert_eq!(execution["strategy"], "worktree", "{execution}");
    assert_eq!(execution["prepared"][0]["id"], "install", "{execution}");
    let root = PathBuf::from(repository.request()["repository"]["root"].as_str().unwrap());
    assert_eq!(runs(&root), 1);
    // The commit's own definition has no environment: a fresh copy, nothing prepared.
    let own = runner.show("probe", &first, Some(&first)).unwrap();
    assert_eq!(own["provenance"]["execution"]["strategy"], "fresh");
    assert!(own["provenance"]["execution"]["prepared"].as_array().is_none_or(Vec::is_empty));
}

#[test]
fn the_order_of_prepare_steps_is_part_of_an_extractions_cache_key() {
    let repository = Repository::new(INSTALL, false);
    fs::write(
        repository.path().join(".projections/generated.json"),
        serde_json::to_vec(&json!({"id":"generated","renderer":"graph","extractor":"command-output",
            "inputs":{"commands":[{"id":"generated","label":"Generated","command":["cat","generated.txt"]}]}}))
        .unwrap(),
    )
    .unwrap();
    let steps = |order: [&str; 2]| {
        let step = |id: &str| json!({"id": id, "run": ["/bin/sh", "-c", format!("printf {id} > generated.txt")], "key": ["deps.lock"]});
        fs::write(
            repository.path().join(".projections/environment.json"),
            serde_json::to_vec(&json!({"format":"projections.environment","version":0,"prepare":order.map(step)})).unwrap(),
        )
        .unwrap();
    };
    steps(["first-step", "last-step"]);
    let first = commit(repository.path());
    fs::write(repository.path().join("src.txt"), "second").unwrap();
    commit(repository.path());
    let cached = || repository.runner(true).with_cache_in(repository.cache.path()).unwrap();
    let text = |document: Value| serde_json::to_string(&document["extraction"]).unwrap();
    assert!(text(cached().show("generated", &first, Some("working-tree")).unwrap()).contains("last-step"));
    // The same steps the other way round, not yet committed: the last one wins, so it's another extraction.
    steps(["last-step", "first-step"]);
    let reordered = text(cached().show("generated", &first, Some("working-tree")).unwrap());
    assert!(reordered.contains("first-step") && !reordered.contains("last-step"), "{reordered}");
}

#[test]
fn concurrent_runs_never_share_a_workspace() {
    let repository = Repository::new(INSTALL, true);
    let head = git(repository.path(), &["rev-parse", "HEAD"]);
    let runner = repository.runner(true);
    let first = projections_cli::workspaces::lease(&runner, &head, Strategy::Worktree, None).unwrap();
    let second = projections_cli::workspaces::lease(&runner, &head, Strategy::Worktree, None).unwrap();
    assert_ne!(first.root, second.root);
    drop(first);
    let third = projections_cli::workspaces::lease(&runner, &head, Strategy::Worktree, None).unwrap();
    assert!(third.root.to_string_lossy().contains("worktree-0"));
    let listed = projections_cli::workspaces::list(&runner).unwrap();
    assert!(listed.iter().all(|workspace| workspace["busy"] == true));
    // A busy workspace is never removed.
    assert!(projections_cli::workspaces::clean(&runner).unwrap().is_empty());
}

#[test]
fn without_an_environment_borrowed_dependencies_are_labelled_approximate() {
    let repository = Repository::new(INSTALL, false);
    let first = git(repository.path(), &["rev-parse", "HEAD"]);
    fs::write(repository.path().join("src.txt"), "second").unwrap();
    commit(repository.path());
    let runner = repository.runner(true);
    // Same lockfiles: exact, with dependencies borrowed from the checkout.
    let document = runner.show("probe", &first, None).unwrap();
    assert_eq!(document["provenance"]["execution"]["fidelity"], "exact");
    assert_eq!(
        repository.request()["repository"]["checkout"],
        json!(projections_extractor_sdk::canonical(repository.path()).unwrap())
    );
    // The working tree's lockfile changed: approximate, naming it.
    fs::write(repository.path().join("package-lock.json"), r#"{"v":2}"#).unwrap();
    let document = runner.show("probe", &first, None).unwrap();
    assert_eq!(document["provenance"]["execution"]["fidelity"], "approximate");
    assert!(
        document["provenance"]["limitations"]
            .as_array()
            .unwrap()
            .iter()
            .any(|text| text.as_str().unwrap().contains("package-lock.json")),
        "{document}"
    );
    // With prepare steps, the commit's own dependencies are installed in its
    // workspace, so the working tree's lockfiles don't matter.
    let declared = Repository::new(INSTALL, true);
    let old = git(declared.path(), &["rev-parse", "HEAD"]);
    fs::write(declared.path().join("src.txt"), "second").unwrap();
    commit(declared.path());
    fs::write(declared.path().join("package-lock.json"), r#"{"v":2}"#).unwrap();
    let document = declared.runner(true).show("probe", &old, None).unwrap();
    assert_eq!(document["provenance"]["execution"]["fidelity"], "exact");
    assert_eq!(document["provenance"]["execution"]["prepared"][0]["id"], "install");
}

#[test]
fn a_borrowed_lockfile_reached_through_a_link_keys_the_extraction_by_what_it_holds() {
    let repository = Repository::new(INSTALL, false);
    let path = repository.path();
    fs::remove_file(path.join("package-lock.json")).unwrap();
    fs::write(path.join("selected.lock"), "{}").unwrap();
    std::os::unix::fs::symlink("selected.lock", path.join("package-lock.json")).unwrap();
    let first = commit(path);
    fs::write(path.join("src.txt"), "second").unwrap();
    commit(path);
    let runner = repository.runner(true).with_cache_in(repository.cache.path()).unwrap();
    let request = repository.requests.path().join("request.json");
    let ran = |runner: &Runner| {
        let _ = fs::remove_file(&request);
        runner.show("probe", &first, None).unwrap();
        request.exists()
    };
    assert!(ran(&runner), "extracted the first time");
    // A linked lockfile can't be compared by its link: the commit's borrowed dependencies are approximate.
    let document = runner.show("probe", &first, None).unwrap();
    assert_eq!(document["provenance"]["execution"]["fidelity"], "approximate", "{document}");
    assert!(
        document["provenance"]["limitations"].to_string().contains("package-lock.json"),
        "{document}"
    );
    assert!(!ran(&runner), "reused while the borrowed dependencies are the same");
    // The link is unchanged, but what it points to, which the run reads, isn't: the extraction runs again.
    fs::write(path.join("selected.lock"), r#"{"v":2}"#).unwrap();
    assert!(ran(&runner), "reused though the borrowed lockfile changed");
}

#[test]
fn a_lockfile_that_cant_pin_what_an_extractor_reads_is_never_its_failures_reason() {
    // The trial's repro: a failing command extractor (a .NET build's error), and, only in the working tree, the
    // lockfile of a custom renderer's package under the definition directory.
    let repository = Repository::new(INSTALL, false);
    let path = repository.path();
    fs::write(
        path.join(".projections/failing.json"),
        serde_json::to_vec(
            &json!({"id": "failing", "renderer": "graph", "extractor": {"command": ["/bin/sh", "-c",
            "echo 'src/Foo.cs(54,34): error CS0103: The name Strings does not exist' >&2; exit 1"]}}),
        )
        .unwrap(),
    )
    .unwrap();
    let first = commit(path);
    fs::write(path.join("src.txt"), "second").unwrap();
    commit(path);
    fs::create_dir_all(path.join(".projections/surface/renderer")).unwrap();
    fs::write(path.join(".projections/surface/renderer/package-lock.json"), "{}").unwrap();
    let runner = repository.runner(true).with_workspace(Some(Strategy::Worktree));
    let error = format!("{:#}", runner.show("failing", &first, None).unwrap_err());
    assert!(!error.contains("lockfiles differ"), "{error}");
    // Nor is the extraction of that commit approximate for it.
    let document = runner.show("probe", &first, None).unwrap();
    assert_eq!(document["provenance"]["execution"]["fidelity"], "exact", "{document}");
    // A lockfile that may pin what it reads still is: the repository's own, which a shell command could read.
    fs::write(path.join("package-lock.json"), r#"{"v":2}"#).unwrap();
    let error = format!("{:#}", runner.show("failing", &first, None).unwrap_err());
    assert!(
        error.contains("lockfiles differ from the working tree's (package-lock.json)"),
        "{error}"
    );
}

#[test]
fn a_run_borrowing_a_renderers_packages_is_keyed_by_the_working_trees_lockfiles() {
    // A Node command reading a custom renderer's directory, whose lockfile the commit has too: placement never installs
    // Projections' own packages, so the run borrows the working tree's, and its cached result is keyed by them.
    let repository = Repository::new(INSTALL, false);
    let path = repository.path();
    let runs = repository.requests.path().join("runs");
    fs::create_dir_all(path.join(".projections/surface/renderer")).unwrap();
    fs::write(path.join(".projections/surface/renderer/package.json"), "{}").unwrap();
    fs::write(path.join(".projections/surface/renderer/package-lock.json"), r#"{"v":1}"#).unwrap();
    let script = format!(
        "require('fs').appendFileSync({}, 'run\\n'); process.stdout.write({})",
        serde_json::to_string(&runs).unwrap(),
        serde_json::to_string(EXTRACTION).unwrap()
    );
    fs::write(
        path.join(".projections/surface.json"),
        serde_json::to_vec(
            &json!({"id": "surface", "renderer": "graph", "extractor": {"command": ["node", "-e", script]},
            "inputs": {"package": ".projections/surface/renderer/package.json"}}),
        )
        .unwrap(),
    )
    .unwrap();
    let first = commit(path);
    fs::write(path.join("src.txt"), "second").unwrap();
    commit(path);
    fs::write(path.join(".projections/surface/renderer/package-lock.json"), r#"{"v":2}"#).unwrap();
    let runner = repository
        .runner(true)
        .with_workspace(Some(Strategy::Worktree))
        .with_cache_in(repository.cache.path())
        .unwrap();
    let count = || fs::read_to_string(&runs).map(|text| text.lines().count()).unwrap_or(0);
    runner.show("surface", &first, None).unwrap();
    runner.show("surface", &first, None).unwrap();
    assert_eq!(count(), 1, "reused while what it borrowed is the same");
    // The working tree's packages it borrowed changed: never the earlier result.
    fs::write(path.join(".projections/surface/renderer/package-lock.json"), r#"{"v":3}"#).unwrap();
    runner.show("surface", &first, None).unwrap();
    assert_eq!(count(), 2, "extracted again");
}

#[test]
fn the_strategies_fall_back_and_explain_themselves() {
    let repository = Repository::new(INSTALL, false);
    let first = git(repository.path(), &["rev-parse", "HEAD"]);
    fs::write(repository.path().join("src.txt"), "second").unwrap();
    commit(repository.path());
    // A tiny repository chooses fresh copies automatically.
    let runner = repository.runner(true);
    let choice = projections_cli::workspaces::choose(&runner, None, None).unwrap();
    assert_eq!(choice.strategy, Strategy::Fresh);
    assert_eq!(choice.source, "automatic");
    let document = runner.show("probe", &first, None).unwrap();
    assert_eq!(document["provenance"]["execution"]["strategy"], "fresh");
    assert_eq!(repository.request()["repository"]["mode"], "materialized");
    // The environment file's strategy is the team's; a flag overrides it.
    let choice = projections_cli::workspaces::choose(&runner, None, Some("clone")).unwrap();
    assert_eq!((choice.strategy, choice.source), (Strategy::Clone, "environment"));
    let choice = projections_cli::workspaces::choose(&runner, Some(Strategy::Worktree), Some("clone")).unwrap();
    assert_eq!((choice.strategy, choice.source), (Strategy::Worktree, "flag"));
    // none: an actionable failure.
    let error = repository
        .runner(true)
        .with_workspace(Some(Strategy::None))
        .show("probe", &first, None)
        .unwrap_err();
    let error = format!("{error:#}");
    assert!(error.contains("--ci") && error.contains("--workspace"), "{error}");
    // sparse without a scope: a full worktree, saying so.
    let document = repository
        .runner(true)
        .with_workspace(Some(Strategy::Sparse))
        .show("probe", &first, None)
        .unwrap();
    assert_eq!(document["provenance"]["execution"]["strategy"], "worktree");
    assert!(
        document["provenance"]["limitations"]
            .as_array()
            .unwrap()
            .iter()
            .any(|text| text.as_str().unwrap().contains("needs a declared scope"))
    );
    // clone: seeded from the checkout copy-on-write (APFS, btrfs, XFS), with its
    // ignored dependencies, or a worktree, saying why.
    fs::create_dir_all(repository.path().join("deps")).unwrap();
    fs::write(repository.path().join("deps/installed"), "from the checkout").unwrap();
    let document = repository
        .runner(true)
        .with_workspace(Some(Strategy::Clone))
        .show("probe", &first, None)
        .unwrap();
    let root = PathBuf::from(repository.request()["repository"]["root"].as_str().unwrap());
    assert_eq!(fs::read_to_string(root.join("src.txt")).unwrap(), "first");
    if projections_cli::workspaces::clones(repository.path()) {
        assert_eq!(document["provenance"]["execution"]["strategy"], "clone");
        assert_eq!(fs::read_to_string(root.join("deps/installed")).unwrap(), "from the checkout");
    } else {
        assert!(
            document["provenance"]["limitations"]
                .as_array()
                .unwrap()
                .iter()
                .any(|text| text.as_str().unwrap().contains("copy-on-write"))
        );
    }
}

#[test]
fn a_sparse_workspace_holds_only_the_scope() {
    let repository = Repository::new(INSTALL, false);
    fs::create_dir_all(repository.path().join("api")).unwrap();
    fs::write(repository.path().join("api/schema.txt"), "v1").unwrap();
    let definition = repository.path().join(".projections/probe.json");
    let mut probe: Value = serde_json::from_slice(&fs::read(&definition).unwrap()).unwrap();
    probe["execution"]["scope"] = json!(["api", ".projections"]);
    fs::write(&definition, serde_json::to_vec(&probe).unwrap()).unwrap();
    let first = commit(repository.path());
    fs::write(repository.path().join("api/schema.txt"), "v2").unwrap();
    commit(repository.path());
    let document = repository
        .runner(true)
        .with_workspace(Some(Strategy::Sparse))
        .show("probe", &first, None)
        .unwrap();
    assert_eq!(document["provenance"]["execution"]["strategy"], "sparse");
    let root = PathBuf::from(repository.request()["repository"]["root"].as_str().unwrap());
    assert_eq!(fs::read_to_string(root.join("api/schema.txt")).unwrap(), "v1");
    assert!(!root.join("src.txt").exists());
}

/// An extractor, on the Python module, that saves what `request.files()`
/// lists and what it reads by path of the prepared dependencies to `$PROBE`.
const FILES_PROBE: &str = r#"
import json, os
from projections import request, result

installed = os.path.join(request.root, "deps", "installed")
with open(os.environ["PROBE"], "w") as probe:
    json.dump({"mode": request.repository["mode"], "listed": "file" in (request.repository.get("files") or {}),
        "files": request.files(), "installed": open(installed).read() if os.path.exists(installed) else None,
        "generated": os.path.exists(os.path.join(request.root, "generated.txt"))}, probe)
result(entities=[])
"#;

#[test]
fn files_are_the_revisions_own_in_every_workspace_mode_with_or_without_prepare() {
    // The prepare step installs ignored dependencies and generates a file Git doesn't ignore.
    let repository = Repository::new(&format!("{INSTALL} && echo generated > generated.txt"), true);
    fs::write(repository.path().join("extract.py"), FILES_PROBE).unwrap();
    fs::write(
        repository.path().join(".projections/probe.json"),
        serde_json::to_vec(&json!({"id":"probe","renderer":"graph",
            "extractor":{"command":["python3","extract.py"],"sources":["extract.py"]},
            "execution":{"environment":["PROBE"]}}))
        .unwrap(),
    )
    .unwrap();
    let first = commit(repository.path());
    fs::write(repository.path().join("src.txt"), "second").unwrap();
    commit(repository.path());
    let own = json!([
        ".gitignore",
        ".projections/environment.json",
        ".projections/probe.json",
        "deps.lock",
        "extract.py",
        "package-lock.json",
        "src.txt"
    ]);
    // The clean HEAD, read in place as it is (--in-place): nothing is prepared.
    repository.runner(true).with_in_place(true).show("probe", "HEAD", None).unwrap();
    let probe = repository.request();
    assert_eq!((&probe["mode"], &probe["listed"]), (&json!("in-place"), &json!(true)), "{probe}");
    assert_eq!(probe["files"], own);
    assert_eq!(probe["installed"], Value::Null);
    // Another commit, in a fresh copy and in a worktree: prepared there, and
    // the prepared files are on disk to read by path, but files() is the same.
    for (strategy, mode) in [(Strategy::Fresh, "materialized"), (Strategy::Worktree, "workspace")] {
        let document = repository
            .runner(true)
            .with_workspace(Some(strategy))
            .show("probe", &first, None)
            .unwrap();
        assert_eq!(document["provenance"]["execution"]["prepared"][0]["id"], "install", "{mode}");
        let probe = repository.request();
        assert_eq!((&probe["mode"], &probe["listed"]), (&json!(mode), &json!(true)), "{probe}");
        assert_eq!(probe["files"], own, "{mode}");
        assert_eq!((&probe["installed"], &probe["generated"]), (&json!("one"), &json!(true)), "{mode}");
    }
}

#[test]
fn an_untracked_file_is_listed_in_place_in_the_working_tree_with_or_without_prepare() {
    let repository = Repository::new(INSTALL, true);
    fs::write(repository.path().join("extract.py"), FILES_PROBE).unwrap();
    fs::write(
        repository.path().join(".projections/probe.json"),
        serde_json::to_vec(&json!({"id":"probe","renderer":"graph",
            "extractor":{"command":["python3","extract.py"],"sources":["extract.py"]},
            "execution":{"environment":["PROBE"]}}))
        .unwrap(),
    )
    .unwrap();
    commit(repository.path());
    // A new file the user hasn't committed yet, which Git doesn't ignore.
    fs::write(repository.path().join("new.txt"), "uncommitted").unwrap();
    let own = json!([
        ".gitignore",
        ".projections/environment.json",
        ".projections/probe.json",
        "deps.lock",
        "extract.py",
        "new.txt",
        "package-lock.json",
        "src.txt"
    ]);
    let runner = repository.runner(true);
    runner.show("probe", "working-tree", None).unwrap();
    let probe = repository.request();
    assert_eq!(
        (&probe["mode"], &probe["files"], &probe["installed"]),
        (&json!("in-place"), &own, &Value::Null),
        "{probe}"
    );
    // Prepared in the working tree: the dependencies are there to read, the listing is unchanged.
    runner.prepare_environment(None, &environment::Options::default()).unwrap();
    runner.show("probe", "working-tree", None).unwrap();
    let probe = repository.request();
    assert_eq!(
        (&probe["mode"], &probe["files"], &probe["installed"]),
        (&json!("in-place"), &own, &json!("one")),
        "{probe}"
    );
}

#[test]
fn a_sparse_working_trees_absent_files_are_not_listed() {
    let repository = Repository::new(INSTALL, false);
    fs::write(repository.path().join("extract.py"), FILES_PROBE).unwrap();
    fs::write(
        repository.path().join(".projections/probe.json"),
        serde_json::to_vec(&json!({"id":"probe","renderer":"graph",
            "extractor":{"command":["python3","extract.py"],"sources":["extract.py"]},
            "execution":{"environment":["PROBE"]}}))
        .unwrap(),
    )
    .unwrap();
    commit(repository.path());
    // Left out of the checkout as sparse checkout leaves files: Git doesn't report it deleted.
    git(repository.path(), &["update-index", "--skip-worktree", "src.txt"]);
    fs::remove_file(repository.path().join("src.txt")).unwrap();
    repository.runner(true).show("probe", "working-tree", None).unwrap();
    let probe = repository.request();
    assert_eq!(probe["mode"], "in-place", "{probe}");
    assert!(!probe["files"].as_array().unwrap().contains(&json!("src.txt")), "{probe}");
    assert!(probe["files"].as_array().unwrap().contains(&json!("deps.lock")), "{probe}");
}

/// Whether npm runs here; the Node install tests need it.
fn npm() -> bool {
    Command::new("npm")
        .arg("--version")
        .output()
        .is_ok_and(|output| output.status.success())
}

/// Turns `repository`'s probe into a Node extractor of an npm project at
/// `version`, whose lockfile is in sync with its manifest unless `broken`.
/// Its `preinstall` script would leave `script-ran` behind.
fn node_project(repository: &Repository, version: &str, broken: bool) {
    let path = repository.path();
    fs::write(path.join(".gitignore"), "deps/\nnode_modules/\n").unwrap();
    fs::write(
        path.join(".projections/probe.mjs"),
        format!(
            "import {{readFileSync, writeFileSync}} from 'node:fs'\n\
             writeFileSync(process.env.PROBE, readFileSync(0))\n\
             process.stdout.write({EXTRACTION:?})\n"
        ),
    )
    .unwrap();
    fs::write(
        path.join(".projections/probe.json"),
        serde_json::to_vec(&json!({"id":"probe","renderer":"graph",
            "extractor":{"command":["node",".projections/probe.mjs"]},
            "execution":{"environment":["PROBE"]}}))
        .unwrap(),
    )
    .unwrap();
    let mut manifest = json!({"name":"probe","version":version,
        "scripts":{"preinstall":"node -e \"require('fs').writeFileSync('script-ran', '')\""}});
    if broken {
        manifest["dependencies"] = json!({"local": "file:local"});
    }
    fs::write(path.join("package.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
    fs::write(
        path.join("package-lock.json"),
        serde_json::to_vec(&json!({"name":"probe","version":version,"lockfileVersion":3,"requires":true,
            "packages":{"":{"name":"probe","version":version}}}))
        .unwrap(),
    )
    .unwrap();
}

/// A runner with its own npm home, so installs share no cache with the machine's.
fn node_runner(repository: &Repository, home: &Path) -> Runner {
    repository
        .runner(true)
        .with_workspace(Some(Strategy::Worktree))
        .with_variables(BTreeMap::from([
            (
                "PROBE".to_owned(),
                repository.requests.path().join("request.json").to_string_lossy().into_owned(),
            ),
            ("HOME".to_owned(), home.to_string_lossy().into_owned()),
        ]))
}

fn limitations(document: &Value) -> String {
    document["provenance"]["limitations"].to_string()
}

#[test]
fn a_node_extractor_installs_a_commit_whose_lockfile_differs_with_scripts_disabled() {
    if !npm() {
        eprintln!("skipped: npm is not on PATH");
        return;
    }
    let repository = Repository::new(INSTALL, false);
    let home = tempfile::tempdir().unwrap();
    node_project(&repository, "1.0.0", false);
    let old = commit(repository.path());
    node_project(&repository, "2.0.0", false);
    let same = commit(repository.path());
    fs::write(repository.path().join("src.txt"), "third").unwrap();
    commit(repository.path());
    let runner = node_runner(&repository, home.path());
    let checkout = json!(projections_extractor_sdk::canonical(repository.path()).unwrap());

    // The old commit's lockfile differs: its workspace installs it, without running its scripts.
    let document = runner.show("probe", &old, None).unwrap();
    let execution = &document["provenance"]["execution"];
    assert_eq!(execution["fidelity"], "exact", "{document}");
    assert_eq!(execution["prepared"][0]["id"], "node-install", "{execution}");
    let request = repository.request();
    assert_eq!(request["repository"]["checkout"], request["repository"]["root"]);
    let root = PathBuf::from(request["repository"]["root"].as_str().unwrap());
    assert!(!root.join("script-ran").exists());
    assert!(limitations(&document).contains("npm ci --ignore-scripts"), "{document}");
    // Again: the workspace's install is current, so nothing runs.
    let installed = projections_cli::workspaces::list(&runner).unwrap()[0]["prepared"].clone();
    runner.show("probe", &old, None).unwrap();
    assert_eq!(projections_cli::workspaces::list(&runner).unwrap()[0]["prepared"], installed);

    // A commit whose lockfile matches the working tree's borrows its installation.
    let document = runner.show("probe", &same, None).unwrap();
    assert_eq!(document["provenance"]["execution"]["fidelity"], "exact");
    assert!(document["provenance"]["execution"]["prepared"].as_array().is_none_or(Vec::is_empty));
    assert_eq!(repository.request()["repository"]["checkout"], checkout);
}

#[test]
fn a_failed_node_install_is_a_limitation_and_borrows_the_working_trees_packages() {
    if !npm() {
        eprintln!("skipped: npm is not on PATH");
        return;
    }
    let repository = Repository::new(INSTALL, false);
    let home = tempfile::tempdir().unwrap();
    // npm ci refuses a lockfile out of sync with its manifest, before reaching any registry.
    node_project(&repository, "1.0.0", true);
    let broken = commit(repository.path());
    node_project(&repository, "2.0.0", false);
    commit(repository.path());
    let runner = node_runner(&repository, home.path());
    let document = runner.show("probe", &broken, None).unwrap();
    assert_eq!(document["provenance"]["execution"]["fidelity"], "approximate");
    let limitations = limitations(&document);
    assert!(
        limitations.contains("installing its own Node packages failed") && limitations.contains("Prepare step node-install"),
        "{limitations}"
    );
    assert_eq!(
        repository.request()["repository"]["checkout"],
        json!(projections_extractor_sdk::canonical(repository.path()).unwrap())
    );
}

/// A repository whose `probe` extractor runs `node` and whose Yarn 4 lockfile differs at each commit, so each commit
/// but the last installs its own Node packages; and a directory of programs to put on `PATH`: a `node` that prints
/// an extraction, `git`, and `yarn` when given its script.
fn yarn_repository(yarn: Option<&str>) -> (tempfile::TempDir, tempfile::TempDir) {
    use std::os::unix::fs::PermissionsExt;
    let root = tempfile::tempdir().unwrap();
    let path = root.path();
    git(path, &["init", "--template=", "--quiet"]);
    fs::create_dir_all(path.join(".github/projections")).unwrap();
    fs::write(
        path.join(".github/projections/probe.json"),
        r#"{"id":"probe","renderer":"graph","extractor":{"command":["node","probe.mjs"]}}"#,
    )
    .unwrap();
    fs::write(path.join(".gitignore"), "node_modules/\n").unwrap();
    fs::write(path.join("package.json"), r#"{"name":"probe","packageManager":"yarn@4.5.0"}"#).unwrap();
    for version in ["one", "two", "three"] {
        fs::write(path.join("yarn.lock"), format!("__metadata:\n  version: 8\n# {version}\n")).unwrap();
        commit(path);
    }
    let bin = tempfile::tempdir().unwrap();
    let program = |name: &str, script: &str| {
        let file = bin.path().join(name);
        fs::write(&file, format!("#!/bin/sh\n{script}")).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
    };
    program("node", &format!("cat > /dev/null\nprintf '%s' '{EXTRACTION}'\n"));
    let found = String::from_utf8(Command::new("sh").args(["-c", "command -v git"]).output().unwrap().stdout).unwrap();
    std::os::unix::fs::symlink(found.trim(), bin.path().join("git")).unwrap();
    if let Some(yarn) = yarn {
        program("yarn", yarn);
    }
    (root, bin)
}

/// Runs the CLI in `root` with only `bin` on `PATH`: its stdout and stderr.
fn run_with(root: &Path, bin: &Path, cache: &Path, args: &[&str]) -> (String, String) {
    let output = Command::new(env!("CARGO_BIN_EXE_projections"))
        .args(args)
        .current_dir(root)
        .env("PATH", bin)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("PROJECTIONS_CACHE_DIR", cache)
        .output()
        .unwrap();
    (
        String::from_utf8_lossy(&output.stdout).into_owned(),
        String::from_utf8_lossy(&output.stderr).into_owned(),
    )
}

#[test]
fn a_failed_node_install_says_why_error_first_and_its_log_keeps_what_it_wrote() {
    let (repository, bin) = yarn_repository(Some(concat!(
        "echo '➤ YN0000: · Yarn 4.5.0'\n",
        "echo '➤ YN0000: ┌ Resolution step'\n",
        "echo '➤ YN0028: │ The lockfile would have been modified by this install, which is explicitly forbidden.' >&2\n",
        "echo '➤ YN0000: · Failed with errors in 0s'\n",
        "exit 1\n",
    )));
    let cache = tempfile::tempdir().unwrap();
    let (stdout, stderr) = run_with(
        repository.path(),
        bin.path(),
        cache.path(),
        &["compare", "HEAD~2..HEAD~1", "-p", "probe", "--trust", "--no-cache"],
    );
    // The comparison says once why both commits' installs failed: the first error, then the log.
    let error = "➤ YN0028: │ The lockfile would have been modified by this install";
    assert_eq!(stdout.matches(error).count(), 1, "{stdout}");
    let note = stdout
        .lines()
        .position(|line| line.starts_with("Note: Installing the own Node packages of commits"))
        .unwrap_or_else(|| panic!("{stdout}"));
    let lines: Vec<&str> = stdout.lines().collect();
    assert!(lines[note + 1].trim_start().starts_with(error), "{stdout}");
    assert!(
        stderr.contains(&format!("failed: exited with exit status: 1\n  {error}")),
        "{stderr}"
    );
    // Each log is still there after the run, with what the install wrote to stdout and stderr.
    let logs = lines[note..]
        .iter()
        .find_map(|line| line.trim_start().strip_prefix("Their logs: "))
        .unwrap_or_else(|| panic!("{stdout}"));
    for log in logs.split(", ") {
        let written = fs::read_to_string(log).unwrap_or_else(|error| panic!("{log}: {error}"));
        assert!(written.contains("Yarn 4.5.0") && written.contains(error), "{written}");
    }
}

#[test]
fn a_package_manager_missing_from_path_is_named_once_with_how_to_get_it() {
    let (repository, bin) = yarn_repository(None);
    let cache = tempfile::tempdir().unwrap();
    let missing = "yarn isn't on PATH (package.json declares packageManager yarn@4.5.0): run `corepack enable`";
    let run = |args: &[&str]| run_with(repository.path(), bin.path(), cache.path(), args);

    let (stdout, stderr) = run(&["compare", "HEAD~2..HEAD~1", "-p", "probe", "--trust", "--no-cache"]);
    assert_eq!(
        stdout.matches(missing).count() + stderr.matches(missing).count(),
        1,
        "{stdout}{stderr}"
    );
    assert!(stdout.contains("couldn't install their own Node packages"), "{stdout}");
    assert!(!stderr.contains("preparing node-install"), "{stderr}");

    let (stdout, stderr) = run(&["explore", "--sweep", "-p", "probe", "--trust", "--last", "2"]);
    assert_eq!(
        stdout.matches(missing).count() + stderr.matches(missing).count(),
        1,
        "{stdout}{stderr}"
    );

    let (stdout, _) = run(&["doctor"]);
    assert_eq!(stdout.matches(missing).count(), 1, "{stdout}");
    assert!(!stdout.contains("Nothing is missing."), "{stdout}");
}
