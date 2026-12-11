use crate::source::{FileEntry, GitObjects, Reader, scope_path, within};
use crate::{DEFAULT_STDOUT, MAX_STDOUT, Output, parse_json, strings, tool_failure};
use anyhow::{Context as _, Result, bail, ensure};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use subject::Subject;

mod subject;
mod tokens;

/// The largest request an extractor reads, apart from its upstream extractions.
pub const MAX_REQUEST_BYTES: usize = 2 * 1024 * 1024;
/// Room for upstream extractions: up to eight, together twice the 128 MiB the
/// largest extractor output may be.
pub const MAX_UPSTREAM_BYTES: usize = 2 * 128 * 1024 * 1024;
/// Diagnostics stay short: the runner shows the start and end of a longer stderr.
const MAX_DIAGNOSTIC_BYTES: usize = 32 * 1024;

/// The revision's own files the runner listed in `listing`: a JSON array of
/// repository-relative paths. Sorted by bytes, as [`Reader::list`] sorts them.
fn listed_files(listing: &Path) -> Result<Vec<String>> {
    let bytes = crate::paths::read_file(listing, 1024 * 1024 * 1024)
        .with_context(|| format!("Cannot read the revision's file list {}", listing.display()))?;
    let mut files: Vec<String> =
        serde_json::from_slice(&bytes).with_context(|| format!("Invalid file list {}: expected an array of paths", listing.display()))?;
    for file in &files {
        ensure!(
            !file.is_empty() && crate::paths::repository_path(file).is_ok_and(|normalized| &normalized == file),
            "The revision's file list names {file}, which isn't a normalized repository-relative path"
        );
    }
    files.sort();
    files.dedup();
    Ok(files)
}

/// One tool run: what [`Context::run`] hands to the tool runner.
pub struct Invocation<'a> {
    pub argv: &'a [String],
    pub cwd: &'a Path,
    pub stdin: Option<&'a str>,
    pub environment: &'a BTreeMap<String, String>,
    /// The most the tool may write to stdout: [`Context::max_tool_output`].
    pub max_stdout: usize,
}

/// Two extractions to compare, and the comparator to compare them with: what
/// [`Context::compare`] hands to the comparison service.
pub struct ComparisonRequest<'a> {
    pub before: &'a Value,
    pub after: &'a Value,
    /// The comparator's options; `{}` for none.
    pub options: &'a Value,
    /// A comparator file (`*.comparator.yaml`): the path diagnostics name and
    /// its bytes, read from the examined revision. `None` for the default
    /// comparator.
    pub file: Option<(&'a str, &'a [u8])>,
}

type Tools = dyn Fn(&Invocation<'_>) -> Result<Output> + Send + Sync;
type Comparisons = dyn Fn(&ComparisonRequest<'_>) -> Result<Value> + Send + Sync;
type Helpers = dyn Fn() -> Result<Option<PathBuf>> + Send + Sync;

/// One extractor invocation: the public extractor request and what this process
/// was given. An extractor reads everything it needs from here, so it works the
/// same whoever starts it.
pub struct Context {
    extractor: String,
    request: Value,
    reader: Reader,
    /// The definition's project, relative to the repository's root; empty for the root.
    project: String,
    /// The project's directory, when the revision is on disk.
    project_root: Option<PathBuf>,
    scope: Option<Vec<String>>,
    /// Build output on disk the revision's files include, repository-relative.
    build_outputs: Vec<String>,
    /// The file listing the revision's own files, which the runner wrote
    /// before any prepare step ran (`repository.files`).
    listing: Option<PathBuf>,
    environment: BTreeMap<String, String>,
    /// The revision's files in the scope, repository-relative.
    repository_files: OnceLock<Vec<String>>,
    /// Those in the project, project-relative.
    files: OnceLock<Vec<String>>,
    tools: Box<Tools>,
    helpers: Box<Helpers>,
    comparisons: Option<Box<Comparisons>>,
    diagnostics: Mutex<String>,
    /// What it reported with [`Context::warn`], or a tool it ran reported, in order.
    warnings: crate::report::Warnings,
    missing: Mutex<BTreeSet<String>>,
    subject: Mutex<Subject>,
}

impl Context {
    /// The context for `request`, run by the extractor named `extractor`, with
    /// this process's environment, running tools as child processes and with no
    /// helper directory.
    pub fn new(extractor: &str, mut request: Value) -> Result<Self> {
        ensure!(request["protocolVersion"] == 0, "Unsupported extractor request version");
        ensure!(
            request["projection"]["definition"].is_object(),
            "Extractor request has no projection definition"
        );
        let mode = request["repository"]["mode"].as_str().unwrap_or("materialized").to_owned();
        let reader = if mode == "git-objects" {
            let git = &request["repository"]["git"];
            let directory = git["directory"]
                .as_str()
                .context("A git-objects request names no repository.git.directory")?;
            let tree = git["tree"].as_str().context("A git-objects request names no repository.git.tree")?;
            Reader::Objects(Box::new(GitObjects::open(Path::new(directory), tree)?))
        } else {
            ensure!(
                ["materialized", "in-place", "workspace"].contains(&mode.as_str()),
                "Unknown repository.mode {mode}"
            );
            let root = request["repository"]["root"]
                .as_str()
                .context("Extractor request has no repository root")?;
            ensure!(Path::new(root).is_absolute(), "Extractor repository root must be absolute");
            let root = crate::canonical(Path::new(root)).context("Cannot resolve extractor repository root")?;
            // Tools resolve paths to their canonical spelling, so the request a helper
            // receives names the canonical root too.
            request["repository"]["root"] = Value::String(root.to_str().context("Extractor repository root is not UTF-8")?.to_owned());
            Reader::Directory {
                root,
                listed: mode != "materialized",
            }
        };
        let project = match request["repository"].get("project") {
            None | Some(Value::Null) => String::new(),
            Some(value) => {
                let text = value.as_str().context("repository.project must be a string")?;
                let project = crate::project_path("", text)?;
                ensure!(
                    project == text,
                    "repository.project must be a normalized repository-relative directory: {text}"
                );
                project
            }
        };
        let project_root = reader.root().map(|root| project_directory(root, &project));
        let scope = match request["repository"].get("scope") {
            None | Some(Value::Null) => None,
            Some(value) => Some(
                strings(value, "repository.scope")?
                    .iter()
                    .map(|path| scope_path(path))
                    .collect::<Result<Vec<_>>>()?,
            ),
        };
        let build_outputs = match request["repository"].get("buildOutputs") {
            None | Some(Value::Null) => Vec::new(),
            Some(value) => {
                ensure!(
                    reader.root().is_some(),
                    "repository.buildOutputs names files on disk, so a git-objects request can't have them"
                );
                strings(value, "repository.buildOutputs")?
                    .iter()
                    .map(|path| scope_path(path))
                    .collect::<Result<Vec<_>>>()?
            }
        };
        let listing = match request["repository"]["files"].get("file") {
            None | Some(Value::Null) => None,
            Some(value) => {
                ensure!(
                    reader.root().is_some(),
                    "repository.files lists files on disk, so a git-objects request can't have it"
                );
                let file = value.as_str().context("repository.files.file must be a string")?;
                ensure!(Path::new(file).is_absolute(), "repository.files.file must be an absolute path");
                Some(PathBuf::from(file))
            }
        };
        Ok(Self {
            extractor: extractor.to_owned(),
            request,
            reader,
            project,
            project_root,
            scope,
            build_outputs,
            listing,
            environment: std::env::vars().collect(),
            repository_files: OnceLock::new(),
            files: OnceLock::new(),
            tools: Box::new(crate::process::run_invocation),
            helpers: Box::new(|| Ok(None)),
            comparisons: None,
            diagnostics: Mutex::default(),
            warnings: crate::report::Warnings::default(),
            missing: Mutex::default(),
            subject: Mutex::default(),
        })
    }

    /// The context for the request on stdin.
    pub fn read(extractor: &str) -> Result<Self> {
        let mut raw = Vec::new();
        let limit = MAX_REQUEST_BYTES + MAX_UPSTREAM_BYTES;
        std::io::stdin().lock().take(limit as u64 + 1).read_to_end(&mut raw)?;
        ensure!(raw.len() <= limit, "Extractor request exceeds {} MiB", limit / (1024 * 1024));
        let request =
            parse_json(std::str::from_utf8(&raw).context("Extractor request is not UTF-8")?).context("Invalid extractor request")?;
        Self::new(extractor, request)
    }

    /// Replaces the environment variables this extractor reads.
    pub fn with_environment(mut self, environment: BTreeMap<String, String>) -> Self {
        self.environment = environment;
        self
    }

    /// Runs tools with `tools` instead of as child processes.
    pub fn with_tools(mut self, tools: impl Fn(&Invocation<'_>) -> Result<Output> + Send + Sync + 'static) -> Self {
        self.tools = Box::new(tools);
        self
    }

    /// Locates the extractor's own helper files: `resolve` returns their
    /// directory, or `None` when they are in their source locations. It runs on
    /// each [`Context::helper`] lookup, so it can verify the files every time.
    pub fn with_helpers(mut self, resolve: impl Fn() -> Result<Option<PathBuf>> + Send + Sync + 'static) -> Self {
        self.helpers = Box::new(resolve);
        self
    }

    /// Compares extractions with `comparisons`, the runner's comparator
    /// sandbox, for [`Context::compare`]. Without it, `compare` fails.
    pub fn with_comparisons(mut self, comparisons: impl Fn(&ComparisonRequest<'_>) -> Result<Value> + Send + Sync + 'static) -> Self {
        self.comparisons = Some(Box::new(comparisons));
        self
    }

    /// The comparison of two extractions (normalized, of one domain schema) by
    /// the default comparator or a comparator file, validated against them: for
    /// an extractor whose data includes comparisons, such as fixture scenarios.
    /// The runner computes it in the same sandbox as any comparison, so it runs
    /// no repository code and needs no trust. Only runners that provide the
    /// service (the `projections` CLI, for its built-in extractors) can; others
    /// fail with an error saying so.
    pub fn compare(&self, request: &ComparisonRequest<'_>) -> Result<Value> {
        let compare = self
            .comparisons
            .as_ref()
            .context("Comparing extractions needs a runner that provides comparisons, such as the projections CLI")?;
        compare(request)
    }

    /// Uses `files` (repository-relative) as the revision's files instead of
    /// walking the root.
    pub fn with_files(self, files: Vec<String>) -> Self {
        let _ = self.repository_files.set(files);
        self
    }

    /// The extraction of the upstream built-in the definition's
    /// `extractor.upstream` names `name`, normalized, of the same revision.
    pub fn upstream(&self, name: &str) -> Option<&Value> {
        self.request["upstream"].get(name)
    }

    /// The name of the extractor this process runs.
    pub fn extractor(&self) -> &str {
        &self.extractor
    }

    /// The request, with its repository root canonicalized.
    pub fn request(&self) -> &Value {
        &self.request
    }

    /// The project's directory in the examined revision, canonicalized: in a
    /// temporary materialization, a workspace or the user's checkout read in
    /// place. It is the revision's root unless the definition belongs to a
    /// nested project (`repository.project`).
    ///
    /// # Panics
    ///
    /// When the revision is read from Git's object store (`repository.mode`
    /// `git-objects`), which the runner does only for a built-in that declares
    /// `access: files`. Such an extractor reads through [`Context::read_source`],
    /// [`Context::entry`] and [`Context::files`] instead.
    pub fn root(&self) -> &Path {
        self.project_root.as_deref().unwrap_or_else(|| {
            panic!(
                "{} reads the revision from Git objects, with no directory on disk; read files through the Context",
                self.extractor
            )
        })
    }

    /// The project's directory, or `None` when the revision is read from Git objects.
    pub fn directory(&self) -> Option<&Path> {
        self.project_root.as_deref()
    }

    /// The examined revision's root directory, or `None` when it is read from Git objects.
    pub fn repository_root(&self) -> Option<&Path> {
        self.reader.root()
    }

    /// The definition's project, relative to the repository's root
    /// (`repository.project`); empty for the root.
    pub fn project(&self) -> &str {
        &self.project
    }

    /// `relative`, a path in the project (`..` may leave it, but not the
    /// repository), as a repository-relative path.
    pub fn repository_path(&self, relative: &str) -> Result<String> {
        crate::project_path(&self.project, relative)
    }

    /// How the runner gave this extractor the revision: `materialized`,
    /// `in-place`, `workspace` or `git-objects`.
    pub fn mode(&self) -> &str {
        self.request["repository"]["mode"].as_str().unwrap_or("materialized")
    }

    /// The projection definition.
    pub fn definition(&self) -> &Value {
        &self.request["projection"]["definition"]
    }

    /// The declared scope, when the runner enforces one: repository-relative
    /// files and directories. Files outside it aren't listed and can't be read.
    pub fn scope(&self) -> Option<&[String]> {
        self.scope.as_deref()
    }

    /// The project's files, as project-relative POSIX paths in byte order: the
    /// revision's own files, what Git lists for it (a commit's tree; in the
    /// working tree, tracked files and untracked ones it doesn't ignore), with
    /// the build outputs the definition declares; only those in the scope when
    /// one is declared. The runner lists them before any prepare step runs
    /// (`repository.files`), so they are the same in every workspace mode, and
    /// installed dependencies and generated files are never among them, though
    /// they stay on disk to read by path. Files outside the project aren't
    /// listed, but a scope that includes them lets them be read with `..` paths.
    pub fn files(&self) -> Result<&[String]> {
        if let Some(files) = self.files.get() {
            return Ok(files);
        }
        let all = self.repository_files()?;
        let files = if self.project.is_empty() {
            all.to_vec()
        } else {
            let prefix = format!("{}/", self.project);
            all.iter()
                .filter_map(|file| file.strip_prefix(&prefix).map(str::to_owned))
                .collect()
        };
        Ok(self.files.get_or_init(|| files))
    }

    /// The examined revision's files in the scope, repository-relative, in byte order.
    pub fn repository_files(&self) -> Result<&[String]> {
        if let Some(files) = self.repository_files.get() {
            return Ok(files);
        }
        let mut files = match &self.listing {
            Some(listing) => listed_files(listing)?,
            None => self.reader.list()?,
        };
        if !self.build_outputs.is_empty() {
            files.extend(self.build_outputs.iter().cloned());
            files.sort();
            files.dedup();
        }
        if let Some(scope) = &self.scope {
            files.retain(|file| within(scope, file));
        }
        Ok(self.repository_files.get_or_init(|| files))
    }

    /// Fails when a scope is declared and `normalized` is outside it.
    fn in_scope(&self, normalized: &str) -> Result<()> {
        if let Some(scope) = &self.scope
            && !within(scope, normalized)
        {
            bail!(
                "{} read {normalized}, outside its declared scope ({}); declare it in the definition's scope",
                self.extractor,
                scope.join(", ")
            );
        }
        Ok(())
    }

    /// Fails unless `relative` (in the project) is one of the revision's files,
    /// naming it; returns its repository-relative path.
    fn readable(&self, relative: &str) -> Result<String> {
        let normalized = self.repository_path(relative)?;
        self.in_scope(&normalized)?;
        let listed = !matches!(self.reader, Reader::Directory { listed: false, .. }) || self.scope.is_some();
        if listed && self.repository_files()?.binary_search(&normalized).is_err() {
            bail!("{normalized} is not a file of the examined revision (it doesn't exist, or Git ignores it)");
        }
        Ok(normalized)
    }

    /// Whether `relative` is a file or directory of the examined revision: one
    /// of its files, or a directory some file is inside. A path Git ignores in a
    /// checkout isn't part of the revision.
    pub fn exists(&self, relative: &str) -> Result<bool> {
        let normalized = self.repository_path(relative)?;
        if normalized.is_empty() || normalized == self.project {
            return Ok(true);
        }
        // Outside a declared scope the revision's files aren't known: that's an error, not absence.
        self.in_scope(&normalized)?;
        if let (Reader::Directory { root, listed: false }, None) = (&self.reader, &self.scope) {
            return Ok(std::fs::symlink_metadata(crate::path(root, &normalized, true, true)?).is_ok());
        }
        Ok(self.repository_files()?.binary_search(&normalized).is_ok() || self.is_repository_dir(&normalized)?)
    }

    /// Whether the declared input `relative` (a file or folder an input names)
    /// exists at the examined revision. One that doesn't is recorded as missing:
    /// the revision predates it, or it was removed, so the extraction describes the
    /// revision without it and says so ([`Context::finish`]) rather than failing.
    pub fn input_exists(&self, relative: &str) -> Result<bool> {
        let exists = self.exists(relative)?;
        if !exists {
            self.missing_input(relative);
        }
        Ok(exists)
    }

    /// Records a declared input the examined revision lacks: a path that doesn't
    /// exist, or a glob that matches no file.
    pub fn missing_input(&self, input: &str) {
        let input = input.trim_start_matches("./").trim_end_matches('/');
        self.missing.lock().expect("missing inputs lock").insert(input.to_owned());
    }

    /// The declared inputs recorded as missing, in byte order.
    pub fn missing_inputs(&self) -> Vec<String> {
        self.missing.lock().expect("missing inputs lock").iter().cloned().collect()
    }

    /// `extraction` with the missing inputs recorded during the run, as its
    /// `missingInputs`, and, when the extractor checked its subject's anchors
    /// ([`Context::subject_exists`]) and doesn't report `presence` itself, its
    /// `presence`: `absent` when none exists, else `present`. Fails when none
    /// exists but the extractor returned items: an absent subject has none.
    /// [`crate::serve`] applies it to what an extractor returns.
    pub fn finish(&self, mut extraction: Value) -> Result<Value> {
        let missing = self.missing_inputs();
        let Some(object) = extraction.as_object_mut() else {
            return Ok(extraction);
        };
        if !missing.is_empty() {
            object.insert("missingInputs".to_owned(), Value::from(missing));
        }
        self.report_presence(object)?;
        Ok(extraction)
    }

    /// One of the revision's files: whether it is a symlink, and its size.
    pub fn entry(&self, relative: &str) -> Result<FileEntry> {
        let relative = self.readable(relative)?;
        self.reader.entry(&relative)
    }

    /// Whether `relative` (in the project) is a directory of the revision: some file is inside it.
    pub fn is_dir(&self, relative: &str) -> Result<bool> {
        let normalized = self.repository_path(relative)?;
        self.is_repository_dir(&normalized)
    }

    /// Whether the repository-relative `normalized` is a directory of the revision.
    fn is_repository_dir(&self, normalized: &str) -> Result<bool> {
        if let (Reader::Directory { root, listed: false }, None) = (&self.reader, &self.scope) {
            return Ok(crate::path(root, normalized, false, false)?.is_dir());
        }
        if normalized.is_empty() {
            return Ok(true);
        }
        let prefix = format!("{normalized}/");
        Ok(self.repository_files()?.iter().any(|file| file.starts_with(&prefix)))
    }

    /// The bytes of a regular file of the revision, at most `maximum`; never
    /// through a symlink.
    pub fn read_bytes(&self, relative: &str, maximum: usize) -> Result<Vec<u8>> {
        let relative = self.readable(relative)?;
        self.reader.read(&relative, maximum)
    }

    /// A UTF-8 file of the revision (at most 32 MiB), as [`crate::read_source`] reads one.
    pub fn read_source(&self, relative: &str) -> Result<String> {
        String::from_utf8(self.read_bytes(relative, 32 * 1024 * 1024)?)
            .with_context(|| format!("Cannot read UTF-8 extractor input {relative}"))
    }

    /// A JSON file of the revision, parsed by the Engine. A leading byte order
    /// mark is ignored, as Node, npm and .NET ignore it.
    pub fn read_json(&self, relative: &str) -> Result<Value> {
        parse_json(crate::paths::without_bom(&self.read_source(relative)?)).with_context(|| format!("Cannot read JSON input {relative}"))
    }

    /// The generation store's snapshot the runner handed this run
    /// (`request.generations.file`), or an empty one: the first run,
    /// `--regenerate`, or an unreadable file. Reuse a value for an equal
    /// basis with [`crate::Generations::generate`].
    pub fn generations(&self) -> crate::Generations {
        self.request["generations"]["file"]
            .as_str()
            .and_then(|file| std::fs::read_to_string(file).ok())
            .map(|text| crate::Generations::parse(&text))
            .unwrap_or_default()
    }

    /// Whether the invocation explicitly trusts repository code and ecosystem tools.
    pub fn trusted(&self) -> bool {
        self.request["capabilities"]["trusted"] == true
    }

    /// Fails unless the invocation is trusted; call it immediately before running
    /// ecosystem tools or repository code.
    pub fn require_trust(&self) -> Result<()> {
        ensure!(
            self.trusted(),
            "{} executes ecosystem tools or repository code; review it and pass --trust.",
            self.definition()["id"].as_str().unwrap_or("Extractor")
        );
        Ok(())
    }

    /// Where the project's dependencies (such as `node_modules`) are installed
    /// for this run: the project's directory in the root itself in place or in
    /// a prepared workspace, or in the user's working checkout when a
    /// materialized revision borrows them.
    pub fn checkout(&self) -> Result<PathBuf> {
        match self.request["repository"]["checkout"].as_str() {
            Some(checkout) => Ok(project_directory(Path::new(checkout), &self.project)),
            None => bail!(
                "{} resolves the project's installed packages, which this run does not provide (container isolation and Git-object reads omit them)",
                self.extractor
            ),
        }
    }

    /// The base tool environment (a UTF-8 locale, UTC, `PATH`, `SystemRoot`, and
    /// the temporary directory the runner gives the extractor in `TMPDIR`, `TMP`
    /// and `TEMP`) plus each of `names` this process received.
    pub fn environment(&self, names: &[String]) -> BTreeMap<String, String> {
        let mut environment = BTreeMap::from([
            ("LANG".into(), "C.UTF-8".into()),
            ("LC_ALL".into(), "C.UTF-8".into()),
            ("TZ".into(), "UTC".into()),
        ]);
        // The toolchain caches the runner gives every extractor (Projections' own, kept to
        // a budget) are part of the base too: so far Go's build cache, `GOCACHE`.
        let base = ["PATH", "SystemRoot", "TMPDIR", "TMP", "TEMP", "GOCACHE"];
        for name in base.into_iter().chain(names.iter().map(String::as_str)) {
            if let Some(value) = self.environment.get(name) {
                environment.insert(name.into(), value.clone());
            }
        }
        environment
    }

    /// The names the definition grants through `execution.environment`.
    pub fn granted(&self) -> Result<Vec<String>> {
        match self.definition()["execution"].get("environment") {
            Some(names) => strings(names, "execution.environment"),
            None => Ok(vec![]),
        }
    }

    /// The most a tool may write to stdout: what the extractor itself may write,
    /// the definition's `execution.maxOutputBytes` ([`DEFAULT_STDOUT`] unless it
    /// says otherwise, never over [`MAX_STDOUT`]). A tool whose output becomes the
    /// extraction can't usefully write more, and the setting that raises one
    /// raises both.
    pub fn max_tool_output(&self) -> usize {
        self.definition()["execution"]["maxOutputBytes"]
            .as_u64()
            .map_or(DEFAULT_STDOUT, |bytes| usize::try_from(bytes).unwrap_or(MAX_STDOUT))
            .clamp(1, MAX_STDOUT)
    }

    /// Runs a tool without a shell and records its stderr as a diagnostic. Its
    /// stdout is bounded by [`Context::max_tool_output`].
    pub fn run(&self, cwd: &Path, argv: &[String], stdin: Option<&str>, environment: &BTreeMap<String, String>) -> Result<Output> {
        ensure!(
            !argv.is_empty() && !argv[0].is_empty() && argv.iter().all(|part| !part.contains('\0')),
            "Extractor command must be a nonempty argv without NULs"
        );
        let output = (self.tools)(&Invocation {
            argv,
            cwd,
            stdin,
            environment,
            max_stdout: self.max_tool_output(),
        })
        .map_err(|error| crate::report::reported_by_tool(self, error))?;
        self.diagnose(&output.stderr);
        Ok(output)
    }

    /// Reports `warning` about the examined revision without failing: written with the extraction (or its failure
    /// report) as one of its `warnings`, which the runner records among the saved extraction's limitations, and on
    /// stderr. At most [`crate::MAX_WARNINGS`] are kept.
    pub fn warn(&self, warning: crate::Diagnostic) {
        self.diagnose(&format!("warning: {warning}"));
        self.warnings.push(warning);
    }

    /// The warnings reported so far, in order.
    pub fn warnings(&self) -> Vec<crate::Diagnostic> {
        self.warnings.list()
    }

    /// The extractor's helper directory, or `None` when its helpers are in their
    /// source locations.
    pub fn helper_directory(&self) -> Result<Option<PathBuf>> {
        (self.helpers)()
    }

    /// Locates a helper file or directory: `installed` relative to the helper
    /// directory, or `source`, its location in a source checkout.
    pub fn helper(&self, installed: &str, source: PathBuf) -> Result<PathBuf> {
        Ok(match self.helper_directory()? {
            Some(directory) => directory.join(installed),
            None => source,
        })
    }

    /// Adds text to the diagnostics written to stderr when the extractor finishes.
    pub fn diagnose(&self, text: &str) {
        if text.is_empty() {
            return;
        }
        let mut diagnostics = self.diagnostics.lock().expect("diagnostics lock");
        diagnostics.push_str(text);
        if !text.ends_with('\n') {
            diagnostics.push('\n');
        }
        // The latest are kept: a tool's error comes after its warnings.
        if diagnostics.len() > MAX_DIAGNOSTIC_BYTES {
            *diagnostics = crate::process::end(&diagnostics, MAX_DIAGNOSTIC_BYTES);
        }
    }

    /// The diagnostics recorded so far: their last 32 KiB.
    pub fn diagnostics(&self) -> String {
        self.diagnostics.lock().expect("diagnostics lock").clone()
    }
}

/// `project` (repository-relative) in the directory `root`; `root` itself for the root.
fn project_directory(root: &Path, project: &str) -> PathBuf {
    if project.is_empty() {
        root.to_path_buf()
    } else {
        root.join(project)
    }
}

/// Runs a tool with the base environment, the definition's granted variables and
/// `overrides`, after checking trust when `requires_trust`, and returns its stdout.
pub fn execute(
    cx: &Context,
    cwd: &Path,
    argv: Vec<String>,
    stdin: Option<&str>,
    overrides: BTreeMap<String, String>,
    requires_trust: bool,
) -> Result<String> {
    let tool = argv.first().cloned().unwrap_or_default();
    execute_reporting(cx, cwd, argv, stdin, overrides, requires_trust).map_err(|error| tool_failure(&tool, error))
}

/// [`execute`] without its generic tool-installation advice, for helpers whose own
/// error output already says what is missing.
pub fn execute_reporting(
    cx: &Context,
    cwd: &Path,
    argv: Vec<String>,
    stdin: Option<&str>,
    overrides: BTreeMap<String, String>,
    requires_trust: bool,
) -> Result<String> {
    if requires_trust {
        cx.require_trust()?;
    }
    let mut environment = cx.environment(&cx.granted()?);
    environment.extend(overrides);
    Ok(cx.run(cwd, &argv, stdin, &environment)?.stdout)
}

/// [`execute`] for a tool that writes JSON, parsed by the Engine.
pub fn run(cx: &Context, cwd: &Path, argv: Vec<String>, stdin: Option<&str>, environment: BTreeMap<String, String>) -> Result<Value> {
    let output = execute(cx, cwd, argv, stdin, environment, true)?;
    parse_json(&output).context("Extractor tool did not produce valid JSON")
}
