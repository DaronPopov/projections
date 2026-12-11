//! Runs the Node extractor helper this package builds, for the built-in
//! TypeScript compiler extractors (`typescript-public-api`, `effect-di` and `nestjs-di`),
//! and states the rules it reads a package's manifest by for callers that
//! don't run it ([`manifest`]).

use anyhow::{Result, ensure};
use projections_extractor_sdk::{Context, Failure, MAX_REQUEST_BYTES, execute_reporting, parse_json};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::Path;

pub mod manifest;

/// How to install the Node.js the TypeScript compiler extractors run: the project's own.
pub const INSTALL_NODE: &str = "install Node.js 20 or newer (https://nodejs.org/en/download), as the project's own build does";

/// Runs the Node helper shipped with Projections for the TypeScript compiler
/// extractors.
///
/// These extractors examine Node projects, so they use the project's own Node.js
/// (`node` on PATH) and its own installed `typescript` package, resolved
/// from the repository checkout. The helper itself is one self-contained file that
/// needs nothing else; Projections never installs packages.
pub fn node_helper(cx: &Context) -> Result<Value> {
    node_helper_with(cx, cx.request())
}

/// [`node_helper`] with `request` in place of the context's own, for example one
/// whose declared inputs leave out what the revision lacks ([`present_inputs`]).
pub fn node_helper_with(cx: &Context, request: &Value) -> Result<Value> {
    node_helper_reading(cx, request, None)
}

/// [`node_helper_with`] reading only `only` of a grouped definition's `inputs.tsconfigs` (the helper's `--only`), with
/// the entry points the group gives it and the group's compiler: how a group that runs out of memory read together is
/// read one package at a time.
pub fn node_helper_reading(cx: &Context, request: &Value, only: Option<&str>) -> Result<Value> {
    let id = cx.extractor().to_owned();
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("dist").join("extractor.mjs");
    let helper = cx.helper("helpers/node/extractor.mjs", source)?;
    ensure!(
        helper.is_file(),
        "{id} requires the Node extractor helper shipped with Projections ({}); this distribution is incomplete. \
         In a source checkout, build it with `npm run build --workspace @githubnext/projections-typescript-support`",
        helper.display()
    );
    let path = cx.environment(&[]).get("PATH").cloned().unwrap_or_default();
    ensure!(
        std::env::split_paths(&path).any(|directory| ["node", "node.exe"].iter().any(|name| directory.join(name).is_file())),
        "{id} examines a Node project with the repository's own Node.js 20 or newer, \
         which was not found on PATH. Install Node.js as the project's own build does"
    );
    let checkout = cx.checkout()?;
    let request = serde_json::to_string(request)?;
    ensure!(request.len() <= MAX_REQUEST_BYTES, "Extractor request exceeds 2 MiB");
    let mut argv = vec!["node".to_owned()];
    // A definition that sets Node's heap itself (NODE_OPTIONS in execution.environment) keeps it.
    let options = cx.environment(&cx.granted()?).get("NODE_OPTIONS").cloned().unwrap_or_default();
    if !sets_heap(&options)
        && let Some(heap) = heap_mib(total_memory_mib())
    {
        argv.push(format!("--max-old-space-size={heap}"));
    }
    argv.extend([helper.to_string_lossy().into_owned(), id, checkout.to_string_lossy().into_owned()]);
    if let Some(only) = only {
        argv.extend(["--only".to_owned(), only.to_owned()]);
    }
    let output = execute_reporting(cx, cx.root(), argv, Some(&request), BTreeMap::new(), false).map_err(out_of_memory)?;
    parse_json(&output)
}

/// The heap Node may grow the helper's to, in MiB, for a machine (or container) with `total` MiB of memory: three
/// tenths of it, at most 8 GiB, so a large program (a monorepo's packages read together) has room. A sweep runs two
/// extractions at once by default, which together may then take three fifths, leaving the rest to the system. None
/// where that is no more than Node's own default (about 2 GiB on a 64-bit machine with enough memory), or the memory
/// isn't known.
fn heap_mib(total: Option<u64>) -> Option<u64> {
    let heap = (total? * 3 / 10).min(8 * 1024);
    (heap > 2 * 1024).then_some(heap)
}

/// The memory this process may use, in MiB: the machine's, and on Linux at most its control group's limit.
fn total_memory_mib() -> Option<u64> {
    #[cfg(target_os = "linux")]
    {
        let machine = std::fs::read_to_string("/proc/meminfo").ok().and_then(|text| {
            let line = text.lines().find(|line| line.starts_with("MemTotal:"))?;
            line.split_whitespace().nth(1)?.parse::<u64>().ok().map(|kib| kib / 1024)
        });
        let limit = cgroup_limit_mib(|path| std::fs::read_to_string(path).ok());
        match (machine, limit) {
            (Some(machine), Some(limit)) => Some(machine.min(limit)),
            (machine, limit) => machine.or(limit),
        }
    }
    #[cfg(target_os = "macos")]
    {
        let output = std::process::Command::new("/usr/sbin/sysctl")
            .args(["-n", "hw.memsize"])
            .output()
            .ok()?;
        String::from_utf8(output.stdout)
            .ok()?
            .trim()
            .parse::<u64>()
            .ok()
            .map(|bytes| bytes / (1024 * 1024))
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        None
    }
}

/// Whether `NODE_OPTIONS` sets Node's heap itself, in either spelling Node accepts.
fn sets_heap(options: &str) -> bool {
    options.replace('_', "-").contains("--max-old-space-size")
}

/// The tightest memory limit, in MiB, of the control groups `/proc/self/cgroup` lists this process in and of their
/// ancestors, read through `read`: a service's limit can be on its own group while the root's is `max`. A group whose
/// directory isn't under the mount (a container without its own cgroup namespace) is passed over, and the mount root,
/// the container's own group then, still counts.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn cgroup_limit_mib(read: impl Fn(&str) -> Option<String>) -> Option<u64> {
    let groups = read("/proc/self/cgroup")?;
    let mut limits = Vec::new();
    for line in groups.lines() {
        let mut fields = line.splitn(3, ':');
        let (Some(_), Some(controllers), Some(path)) = (fields.next(), fields.next(), fields.next()) else {
            continue;
        };
        let (mount, file) = if controllers.is_empty() {
            ("/sys/fs/cgroup", "memory.max")
        } else if controllers.split(',').any(|controller| controller == "memory") {
            ("/sys/fs/cgroup/memory", "memory.limit_in_bytes")
        } else {
            continue;
        };
        let mut directory = mount.to_owned();
        let mut read_limit = |directory: &str| {
            if let Some(bytes) = read(&format!("{directory}/{file}")).and_then(|text| text.trim().parse::<u64>().ok()) {
                limits.push(bytes / (1024 * 1024));
            }
        };
        read_limit(&directory);
        for segment in path.split('/').filter(|segment| !segment.is_empty()) {
            directory = format!("{directory}/{segment}");
            read_limit(&directory);
        }
    }
    limits.into_iter().min()
}

/// A helper that ran out of heap: what makes the program smaller or gives Node more. Callers that can make the program
/// smaller themselves, as a grouped extraction can by reading one package at a time, recognise it with
/// [`is_out_of_memory`].
#[derive(Debug)]
pub struct OutOfMemory;

impl std::fmt::Display for OutOfMemory {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(
            "The TypeScript program ran out of memory: Node.js reached its heap limit loading and checking it. \
             Select a tsconfig that includes only this package's sources (inputs.tsconfig), or name its entry points \
             (inputs.entrypoints) so the program holds only what they import. Or give Node more memory: set NODE_OPTIONS \
             to --max-old-space-size=<MiB> and list NODE_OPTIONS in the definition's execution.environment",
        )
    }
}

impl std::error::Error for OutOfMemory {}

/// Whether an extraction failed because the helper ran out of heap ([`OutOfMemory`]).
pub fn is_out_of_memory(error: &anyhow::Error) -> bool {
    error.downcast_ref::<OutOfMemory>().is_some()
}

/// Node stops a helper that runs out of heap with an abort and a garbage collector trace, which reads like a crash: the
/// error says it ran out of memory instead, and what makes the program smaller or gives Node more.
fn out_of_memory(error: anyhow::Error) -> anyhow::Error {
    let heap = error.chain().filter_map(|cause| cause.downcast_ref::<Failure>()).any(|failure| {
        let stderr = String::from_utf8_lossy(&failure.stderr);
        stderr.contains("JavaScript heap out of memory") || stderr.contains("Reached heap limit")
    });
    if !heap {
        return error;
    }
    anyhow::Error::new(OutOfMemory)
}

/// The request with only the declared `tsconfig`, `tsconfigs` and `entrypoints`
/// the examined revision has, or `None` when it has none of them (the project
/// predates them). They are the anchors of its subject ([`Context::subject_exists`],
/// and [`Context::subject_found`] for an entry point pattern); each one it lacks is
/// recorded as a missing input: a path it doesn't have, or an entry point pattern
/// (`src/*.ts`) that matches none of its files.
pub fn present_inputs(cx: &Context) -> Result<Option<Value>> {
    let mut request = cx.request().clone();
    // A definition without inputs (one `explore` proposes) has none to leave out; indexing would add `inputs: null`.
    let Some(inputs) = request["projection"]["definition"]
        .get_mut("inputs")
        .filter(|inputs| inputs.is_object())
    else {
        return Ok(Some(request));
    };
    let (mut declared, mut present) = (0, 0);
    let mut keep = |cx: &Context, value: &Value| -> Result<bool> {
        let Some(path) = value.as_str() else {
            return Ok(true);
        };
        declared += 1;
        let exists = if path.contains('*') {
            pattern_exists(cx, path)?
        } else {
            cx.subject_exists(path)?
        };
        present += usize::from(exists);
        Ok(exists)
    };
    if let Some(tsconfig) = inputs.get("tsconfig").cloned()
        && !keep(cx, &tsconfig)?
    {
        inputs.as_object_mut().map(|inputs| inputs.remove("tsconfig"));
    }
    for name in ["tsconfigs", "entrypoints"] {
        match inputs.get_mut(name) {
            Some(Value::Array(items)) => {
                let mut kept = vec![];
                for mut item in items.drain(..) {
                    // A package's subpath map, among several packages' entry points: its own entries that are present.
                    if let Value::Object(entries) = &mut item {
                        let mut present = serde_json::Map::new();
                        for (key, value) in std::mem::take(entries) {
                            if keep(cx, &value)? {
                                present.insert(key, value);
                            }
                        }
                        *entries = present;
                        if !entries.is_empty() {
                            kept.push(item);
                        }
                    } else if keep(cx, &item)? {
                        kept.push(item);
                    }
                }
                *items = kept;
            }
            Some(Value::Object(entries)) => {
                let mut kept = serde_json::Map::new();
                for (key, value) in std::mem::take(entries) {
                    if keep(cx, &value)? {
                        kept.insert(key, value);
                    }
                }
                *entries = kept;
            }
            _ => {}
        }
        if inputs
            .get(name)
            .is_some_and(|value| value.as_array().is_some_and(Vec::is_empty) || value.as_object().is_some_and(serde_json::Map::is_empty))
        {
            inputs.as_object_mut().map(|inputs| inputs.remove(name));
        }
    }
    Ok((declared == 0 || present > 0).then_some(request))
}

/// Whether an entry point pattern (`src/*.ts`) matches one of the revision's files, recording it as an anchor of the
/// subject, and as a missing input when it matches none. It is normalized as a path is (`./src/./*.ts` is `src/*.ts`, and `..` reaches a sibling
/// project), as the extractor resolves it.
fn pattern_exists(cx: &Context, pattern: &str) -> Result<bool> {
    let normalized = cx.repository_path(pattern)?;
    // The directory it names before its first `*` must be in a declared scope, or hold some of it: a pattern that can
    // reach nothing the extractor may examine is an error, as a path outside it is, not absence.
    if let Some(scope) = cx.scope() {
        let fixed = &normalized[..normalized.find('*').unwrap_or(normalized.len())];
        let directory = fixed.rsplit_once('/').map_or("", |(directory, _)| directory);
        let under = |path: &str, parent: &str| parent.is_empty() || path == parent || path.starts_with(&format!("{parent}/"));
        ensure!(
            scope.iter().any(|item| under(directory, item) || under(item, directory)),
            "{} read {normalized}, outside its declared scope ({}); declare it in the definition's scope",
            cx.extractor(),
            scope.join(", ")
        );
    }
    // A declaration counts through the module it declares too (`lib/*.js` reaches `lib/one.d.ts`), as the extractor
    // matches it.
    let exists = cx
        .repository_files()?
        .iter()
        .any(|file| pattern_matches(&normalized, file) || manifest::patterns::pattern_star(&normalized, file).is_some());
    // Matched with Node's subpath patterns rather than the SDK's glob grammar (subject_matches), so anchored directly.
    cx.subject_found(pattern, exists);
    Ok(exists)
}

/// Whether `file` matches `pattern` as Node's subpath patterns match: every `*` stands for the same text, which may
/// span directories.
fn pattern_matches(pattern: &str, file: &str) -> bool {
    let pieces: Vec<&str> = pattern.split('*').collect();
    let (Some(first), Some(last)) = (pieces.first(), pieces.last()) else {
        return false;
    };
    let fixed: usize = pieces.iter().map(|piece| piece.len()).sum();
    if pieces.len() < 2 || file.len() <= fixed || !file.starts_with(first) || !file.ends_with(last) {
        return false;
    }
    let extra = file.len() - fixed;
    extra % (pieces.len() - 1) == 0
        && file
            .get(first.len()..first.len() + extra / (pieces.len() - 1))
            .is_some_and(|star| pieces.join(star) == file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_heap_grows_with_the_machine_up_to_a_bound() {
        assert_eq!(super::heap_mib(None), None);
        // No more than Node's own default: left to Node.
        assert_eq!(super::heap_mib(Some(2 * 1024)), None);
        assert_eq!(super::heap_mib(Some(3 * 1024)), None);
        assert_eq!(super::heap_mib(Some(6 * 1024)), None);
        // A 16 GiB machine gives each of a sweep's two extractions the 4 GiB a monorepo's packages read together needed.
        assert_eq!(super::heap_mib(Some(16 * 1024)), Some(4915));
        assert_eq!(super::heap_mib(Some(64 * 1024)), Some(8 * 1024));
        assert!(super::total_memory_mib().is_none_or(|total| total > 0));
    }

    #[test]
    fn the_heap_node_options_set_is_kept_in_either_spelling() {
        assert!(sets_heap("--max-old-space-size=4096"));
        assert!(sets_heap("--trace-warnings --max_old_space_size=4096"));
        assert!(!sets_heap("--trace-warnings"));
    }

    #[test]
    fn the_memory_limit_is_the_tightest_of_the_process_groups_and_their_ancestors() {
        let files = |entries: &[(&str, &str)]| {
            let entries: BTreeMap<String, String> = entries
                .iter()
                .map(|(path, text)| ((*path).to_owned(), (*text).to_owned()))
                .collect();
            move |path: &str| entries.get(path).cloned()
        };
        const GIB: &str = "4294967296\n";
        // A service limited to 4 GiB under a root without a limit.
        let service = files(&[
            ("/proc/self/cgroup", "0::/system.slice/build.service\n"),
            ("/sys/fs/cgroup/memory.max", "max\n"),
            ("/sys/fs/cgroup/system.slice/memory.max", "max\n"),
            ("/sys/fs/cgroup/system.slice/build.service/memory.max", GIB),
        ]);
        assert_eq!(cgroup_limit_mib(service), Some(4096));
        // cgroup v1, its limit on a parent group, the leaf's absent.
        let v1 = files(&[
            ("/proc/self/cgroup", "12:cpu,cpuacct:/a\n4:memory:/a/b\n"),
            ("/sys/fs/cgroup/memory/memory.limit_in_bytes", "9223372036854771712\n"),
            ("/sys/fs/cgroup/memory/a/memory.limit_in_bytes", GIB),
        ]);
        assert_eq!(cgroup_limit_mib(v1), Some(4096));
        // A container's own group is the mount root; the host's path for it isn't under the mount.
        let container = files(&[("/proc/self/cgroup", "0::/docker/abc\n"), ("/sys/fs/cgroup/memory.max", GIB)]);
        assert_eq!(cgroup_limit_mib(container), Some(4096));
        assert_eq!(
            cgroup_limit_mib(files(&[("/proc/self/cgroup", "0::/\n"), ("/sys/fs/cgroup/memory.max", "max")])),
            None
        );
    }

    #[test]
    fn a_helper_out_of_heap_says_it_ran_out_of_memory() {
        let failure = |stderr: &str| {
            anyhow::Error::from(Failure {
                message: "node exited with signal: 6 (SIGABRT)".into(),
                stdout: Vec::new(),
                stderr: stderr.as_bytes().to_vec(),
            })
        };
        let trace = "<--- Last few GCs --->\n[1:0x1]    25000 ms: Mark-Compact 4000.1 (4100.0) -> 3990.2 (4101.0) MB\n\nFATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n";
        assert!(is_out_of_memory(&out_of_memory(failure(trace))));
        let message = format!("{:#}", out_of_memory(failure(trace)));
        assert!(message.starts_with("The TypeScript program ran out of memory"), "{message}");
        assert!(
            message.contains("--max-old-space-size") && !message.contains("Mark-Compact"),
            "{message}"
        );
        let other = format!("{:#}", out_of_memory(failure("TypeScript analysis failed")));
        assert!(other.contains("TypeScript analysis failed"), "{other}");
    }

    #[test]
    fn an_entry_point_pattern_is_present_when_it_matches_a_file() {
        let root = tempfile::tempdir().unwrap();
        for file in ["tsconfig.json", "src/index.ts", "src/button.ts", "src/deep/one.ts"] {
            let path = root.path().join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "export {};").unwrap();
        }
        let entrypoints = json!({".": "src/index.ts", "./*": "./src/./*.ts", "./components/*": "components/*.tsx"});
        let definition =
            json!({"id": "api", "extractor": "typescript-public-api", "inputs": {"tsconfig": "tsconfig.json", "entrypoints": entrypoints}});
        let cx = projections_extractor_sdk::testing::context(root.path(), definition);
        let request = present_inputs(&cx).unwrap().unwrap();
        // A pattern that matches files is kept beside the fixed entry point; one that matches none is missing.
        assert_eq!(
            request["projection"]["definition"]["inputs"]["entrypoints"],
            json!({".": "src/index.ts", "./*": "./src/./*.ts"})
        );
        assert_eq!(cx.missing_inputs(), ["components/*.tsx"]);
        // Outside a declared scope, a pattern can't be examined: that's an error, as it is for a path.
        let mut request = projections_extractor_sdk::testing::request(
            root.path(),
            json!({"id": "api", "extractor": "typescript-public-api", "inputs": {"entrypoints": {".": "src/index.ts", "./*": "other/*.ts"}}}),
            false,
        );
        request["repository"]["scope"] = json!(["src"]);
        std::fs::create_dir_all(root.path().join("other")).unwrap();
        std::fs::write(root.path().join("other/one.ts"), "export {};").unwrap();
        let scoped = Context::new("typescript-public-api", request.clone()).unwrap();
        let error = present_inputs(&scoped).unwrap_err();
        assert!(format!("{error:#}").contains("outside its declared scope"), "{error:#}");
        // A scope of files is one a pattern of their directory reaches.
        request["repository"]["scope"] = json!(["src/index.ts", "src/button.ts"]);
        request["projection"]["definition"]["inputs"]["entrypoints"] = json!({".": "src/index.ts", "./*": "src/*.ts"});
        let files = Context::new("typescript-public-api", request).unwrap();
        let kept = present_inputs(&files).unwrap().unwrap();
        assert_eq!(
            kept["projection"]["definition"]["inputs"]["entrypoints"],
            json!({".": "src/index.ts", "./*": "src/*.ts"})
        );
        assert!(pattern_matches("src/*/*.ts", "src/one/one.ts"));
        assert!(!pattern_matches("src/*/*.ts", "src/one/two.ts"));
        assert!(!pattern_matches("src/*.ts", "src/.ts"));
    }

    #[test]
    fn an_entry_point_pattern_anchors_the_subject() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("README.md"), "").unwrap();
        let definition = json!({"id": "api", "extractor": "typescript-public-api", "inputs": {"entrypoints": {"./*": "src/*.ts"}}});
        let cx = projections_extractor_sdk::testing::context(root.path(), definition);
        assert!(present_inputs(&cx).unwrap().is_none());
        // A pattern that matches nothing is the only anchor checked, so the subject is absent, and missing once.
        let extraction = cx.finish(json!({"entities": [], "relationships": []})).unwrap();
        assert_eq!(extraction["presence"], "absent");
        assert_eq!(extraction["missingInputs"], json!(["src/*.ts"]));

        std::fs::create_dir_all(root.path().join("src/deep")).unwrap();
        std::fs::write(root.path().join("src/deep/one.ts"), "export {};").unwrap();
        let entrypoints = json!({".": "src/index.ts", "./*": "src/*.ts"});
        let definition = json!({"id": "api", "extractor": "typescript-public-api", "inputs": {"entrypoints": entrypoints}});
        let cx = projections_extractor_sdk::testing::context(root.path(), definition);
        assert!(present_inputs(&cx).unwrap().is_some());
        // A pattern that matches (`*` spanning directories, as Node's does) keeps the subject present beside a missing path.
        let extraction = cx.finish(json!({"entities": [], "relationships": []})).unwrap();
        assert_eq!(extraction["presence"], "present");
        assert_eq!(extraction["missingInputs"], json!(["src/index.ts"]));
    }

    #[test]
    fn a_definition_without_inputs_keeps_none() {
        let root = std::env::temp_dir();
        let cx = projections_extractor_sdk::testing::context(&root, json!({"id": "api", "extractor": "typescript-public-api"}));
        let request = present_inputs(&cx).unwrap().unwrap();
        assert!(request["projection"]["definition"].get("inputs").is_none(), "{request}");
    }

    #[test]
    fn several_packages_entry_points_keep_those_the_revision_has() {
        let root = tempfile::tempdir().unwrap();
        for file in ["a/tsconfig.json", "a/src/index.ts", "b/src/index.ts"] {
            std::fs::create_dir_all(root.path().join(file).parent().unwrap()).unwrap();
            std::fs::write(root.path().join(file), "").unwrap();
        }
        let cx = projections_extractor_sdk::testing::context(
            root.path(),
            json!({"id": "api", "extractor": "typescript-public-api", "inputs": {
                "tsconfigs": ["a/tsconfig.json", "c/tsconfig.json"],
                "entrypoints": [{".": "a/src/index.ts", "./gone": "a/src/gone.ts"}, {".": "b/src/index.ts"}, {".": "c/src/index.ts"}],
            }}),
        );
        let request = present_inputs(&cx).unwrap().unwrap();
        // A package the revision lacks entirely drops out, and so does an entry point it lacks.
        assert_eq!(
            request["projection"]["definition"]["inputs"],
            json!({"tsconfigs": ["a/tsconfig.json"], "entrypoints": [{".": "a/src/index.ts"}, {".": "b/src/index.ts"}]})
        );
    }
}
