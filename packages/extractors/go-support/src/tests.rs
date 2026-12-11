/// An absolute home directory on this platform.
const FAKE_HOME: &str = if cfg!(windows) { r"C:\home\dev" } else { "/home/dev" };

/// An absolute path to a fake `go` on this platform.
const FAKE_GO: &str = if cfg!(windows) {
    r"C:\go\bin\go.exe"
} else {
    "/usr/local/go/bin/go"
};

use super::*;
use projections_extractor_sdk::{Output, TooMuchOutput, testing};
use serde_json::json;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

fn helper() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("helper")
}

#[test]
fn helper_uses_only_the_standard_library() {
    let go_mod = fs::read_to_string(helper().join("go.mod")).unwrap();
    let directive = go_mod.lines().find_map(|line| line.strip_prefix("go ")).unwrap();
    assert_eq!(go_version(&format!("go{directive}")), Some(MINIMUM_GO));
    assert!(!go_mod.contains("require"), "{go_mod}");
    assert!(!helper().join("go.sum").exists());
    assert!(!helper().join("vendor").exists());
    let mut sources = 0;
    for entry in fs::read_dir(helper()).unwrap() {
        let file = entry.unwrap().path();
        if file.extension().is_none_or(|extension| extension != "go") {
            continue;
        }
        sources += 1;
        let source = fs::read_to_string(&file).unwrap();
        // An import block, or single imports, or none.
        let imports = match source.split_once("import (") {
            Some((_, block)) => block.split_once(')').unwrap().0.to_owned(),
            None => source
                .lines()
                .filter_map(|line| line.strip_prefix("import "))
                .collect::<Vec<_>>()
                .join("\n"),
        };
        for import in imports.split_whitespace() {
            let path = import.trim_matches('"');
            assert!(
                !path.split('/').next().unwrap().contains('.'),
                "{path} in {} is not a standard library package",
                file.display()
            );
        }
    }
    assert!(sources >= 2);
}

#[test]
fn patterns_default_to_every_package_and_reject_flags() {
    assert_eq!(patterns(&json!({"inputs":{}})).unwrap(), ["./..."]);
    assert_eq!(patterns(&json!({"inputs":{"patterns":["./api/..."]}})).unwrap(), ["./api/..."]);
    for bad in [json!([]), json!(["-toolexec=x"])] {
        assert!(patterns(&json!({"inputs":{"patterns":bad}})).is_err());
    }
}

#[test]
fn the_module_defaults_to_the_root_and_stays_inside_the_repository() {
    let module_of = |value: Value| module(&json!({"inputs":{"module":value}}));
    assert_eq!(module(&json!({"inputs":{}})).unwrap(), None);
    for root in [json!(null), json!("."), json!("./")] {
        assert_eq!(module_of(root).unwrap(), None);
    }
    assert_eq!(
        module_of(json!("./samples/golang-api/")).unwrap().as_deref(),
        Some("samples/golang-api")
    );
    for bad in [json!("../sibling"), json!("samples/../../x"), json!("/etc"), json!(""), json!(3)] {
        assert!(module_of(bad.clone()).is_err(), "{bad}");
    }
}

#[test]
fn go_versions_parse_major_and_minor() {
    assert_eq!(go_version("go1.24.0\n"), Some((1, 24)));
    assert_eq!(go_version("go1.25rc1"), Some((1, 25)));
    assert_eq!(go_version("go1.21"), Some((1, 21)));
    assert_eq!(go_version("devel go1.27-abcdef Tue"), Some((1, 27)));
    assert_eq!(go_version("unknown"), None);
}

type Run = (Vec<String>, BTreeMap<String, String>);

struct Fake {
    version: Option<&'static str>,
    granted: BTreeMap<String, String>,
    runs: Arc<Mutex<Vec<Run>>>,
    /// What `go run` fails with, if it fails.
    failure: Option<&'static str>,
}

impl Fake {
    /// A trusted context whose environment is the granted variables and whose
    /// `go` answers from the fake toolchain.
    fn context(&self, root: &Path, definition: Value) -> Context {
        let (version, runs, failure) = (self.version, self.runs.clone(), self.failure);
        testing::trusted(root, definition)
            .with_environment(self.granted.clone())
            .with_tools(move |call| {
                let (argv, environment) = (call.argv, call.environment);
                runs.lock().unwrap().push((argv.to_vec(), environment.clone()));
                let version = version.with_context(|| format!("No such file: {}", argv[0]))?;
                if let Some(failure) = failure.filter(|_| argv[1] == "run") {
                    bail!("go exited with exit status: 1: {failure}");
                }
                let stdout = if argv[1..] == ["env", "GOVERSION"] {
                    format!("{version}\n")
                } else if argv[1..] == ["env", "GOMODCACHE"] {
                    match environment.get("HOME") {
                        Some(home) => format!("{home}/go/pkg/mod\n"),
                        None => "\n".into(),
                    }
                } else if argv[1..] == ["env", "GOCACHE"] {
                    match environment.get("HOME") {
                        Some(home) => format!("{home}/.cache/go-build\n"),
                        None => "off\n".into(),
                    }
                } else {
                    r#"{"packages":[]}"#.into()
                };
                if stdout.len() > call.max_stdout {
                    let (tool, limit, written) = (argv[0].clone(), call.max_stdout, Some(stdout.len()));
                    return Err(TooMuchOutput { tool, limit, written }.into());
                }
                Ok(Output {
                    stdout,
                    stderr: String::new(),
                })
            })
    }
}

fn scratch() -> PathBuf {
    static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../target/go-support-unit-tests")
        .join(format!(
            "{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst)
        ));
    fs::create_dir_all(&root).unwrap();
    // As the context resolves it: without the `\\?\` prefix Windows' canonicalize adds.
    projections_extractor_sdk::canonical(&root).unwrap()
}

fn collect_with(fake: &Fake, environment: &[&str]) -> Result<Value> {
    let root = scratch();
    let definition = json!({"id":"go","extractor":"go-example","inputs":{"goPath":FAKE_GO},
        "execution":{"environment":environment}});
    let result = run_helper(&fake.context(&root, definition), "packages", vec!["./...".into()]);
    fs::remove_dir_all(&root).unwrap();
    result
}

fn fake(version: Option<&'static str>, granted: &[(&str, &str)]) -> Fake {
    Fake {
        version,
        granted: granted.iter().map(|(name, value)| (name.to_string(), value.to_string())).collect(),
        runs: Arc::default(),
        failure: None,
    }
}

#[test]
fn missing_or_old_go_reports_the_toolchain_requirement() {
    for version in [None, Some("go1.23.9")] {
        let go = fake(version, &[]);
        let error = format!("{:#}", collect_with(&go, &[]).unwrap_err());
        assert!(error.contains(&requirement("go-example")), "{error}");
        assert_eq!(go.runs.lock().unwrap().len(), 1);
    }
}

#[test]
fn helper_runs_with_local_toolchain_and_the_users_caches() {
    let go = fake(Some("go1.24.0"), &[("HOME", FAKE_HOME)]);
    collect_with(&go, &["HOME"]).unwrap();
    let runs = go.runs.lock().unwrap();
    for (index, name) in [(1, "GOMODCACHE"), (2, "GOCACHE")] {
        let (query, query_env) = &runs[index];
        assert_eq!(query[1..], ["env", name]);
        assert_eq!(query_env["HOME"], FAKE_HOME);
        assert!(!query_env.contains_key("GOPATH"));
    }
    let (argv, env) = &runs[3];
    assert_eq!(argv[1..5], ["run", "-mod=mod", ".", "packages"]);
    assert_eq!(argv[5], "-dir");
    assert_eq!(argv[7], "./...");
    assert_eq!(env["GOTOOLCHAIN"], "local");
    assert_eq!(env["GOMODCACHE"], format!("{FAKE_HOME}/go/pkg/mod"));
    assert_eq!(env["GOCACHE"], format!("{FAKE_HOME}/.cache/go-build"));
    assert!(env["GOPATH"].contains(".projections-go-"));
    // Go's build directories go in a private directory, removed afterwards.
    let work = Path::new(&env["GOTMPDIR"]);
    let temporary = projections_extractor_sdk::canonical(&std::env::temp_dir()).unwrap();
    assert!(work.starts_with(&temporary), "{}", work.display());
    assert!(!work.exists(), "{}", work.display());
    assert!(
        runs.iter()
            .all(|(_, environment)| environment.get("GOTMPDIR") == Some(&env["GOTMPDIR"]))
    );
    assert!(!env.contains_key("GOFLAGS"));
    assert!(!env.contains_key("HOME"));
    assert!(env["PATH"].starts_with(Path::new(FAKE_GO).parent().unwrap().to_str().unwrap()));
    assert!(!env.contains_key("GOPROXY"));
    drop(runs);

    let go = fake(Some("go1.24.0"), &[]);
    let error = format!("{:#}", collect_with(&go, &[]).unwrap_err());
    assert!(error.contains("Cannot determine the Go module cache"), "{error}");

    // A granted module cache needs no query; a build cache Go reports as off
    // falls back to a private one.
    let granted = [
        ("GOMODCACHE", "/ci/modules"),
        ("GOTOOLCHAIN", "auto"),
        ("GOFLAGS", "-mod=mod"),
        ("GOPROXY", "off"),
    ];
    let go = fake(Some("go1.27.1"), &granted);
    collect_with(&go, &granted.map(|(name, _)| name)).unwrap();
    let runs = go.runs.lock().unwrap();
    assert_eq!(runs.len(), 3);
    assert_eq!(runs[1].0[1..], ["env", "GOCACHE"]);
    let (_, env) = &runs[2];
    assert_eq!(env["GOMODCACHE"], "/ci/modules");
    assert_eq!(env["GOTOOLCHAIN"], "auto");
    assert_eq!(env["GOFLAGS"], "-mod=mod");
    assert_eq!(env["GOPROXY"], "off");
    assert!(env["GOCACHE"].contains(".projections-go-"));
    drop(runs);

    let granted = [("GOMODCACHE", "/ci/modules"), ("GOCACHE", "/ci/build")];
    let go = fake(Some("go1.27.1"), &granted);
    collect_with(&go, &granted.map(|(name, _)| name)).unwrap();
    let runs = go.runs.lock().unwrap();
    assert_eq!(runs.len(), 2, "granted caches need no query");
    assert_eq!(runs[1].1["GOCACHE"], "/ci/build");
}

#[test]
fn the_build_cache_the_runner_gives_is_used_without_a_grant() {
    let runner = "/home/dev/.cache/projections/toolchains/go-build";
    let go = fake(Some("go1.27.1"), &[("HOME", FAKE_HOME), ("GOCACHE", runner)]);
    collect_with(&go, &["HOME"]).unwrap();
    let runs = go.runs.lock().unwrap();
    assert!(
        runs.iter().all(|(argv, _)| argv[1..] != ["env", "GOCACHE"]),
        "the user's build cache isn't asked for"
    );
    let (_, env) = runs.last().unwrap();
    assert_eq!(env["GOCACHE"], runner);
}

#[test]
fn a_module_needing_a_newer_go_names_the_toolchain_to_install() {
    let failure = "Extractor tool failed: go: go.mod requires go >= 1.27.4 (running go 1.27.1; GOTOOLCHAIN=local)";
    let advice = toolchain_advice(failure).unwrap();
    assert!(
        advice.starts_with("The module needs Go 1.27.4, and this `go` is 1.27.1."),
        "{advice}"
    );
    assert!(
        advice.contains("install Go 1.27.4") && advice.contains("GOTOOLCHAIN=auto"),
        "{advice}"
    );
    assert_eq!(toolchain_advice("go: cannot find main module"), None);
    let mut go = fake(Some("go1.27.1"), &[("HOME", FAKE_HOME)]);
    go.failure = Some("go: go.mod requires go >= 1.27.4 (running go 1.27.1; GOTOOLCHAIN=local)");
    let error = format!("{:#}", collect_with(&go, &["HOME"]).unwrap_err());
    assert!(error.starts_with("The module needs Go 1.27.4"), "{error}");
}

#[test]
fn a_helper_over_the_output_limit_says_so_and_how_to_raise_it() {
    let (go, root) = (fake(Some("go1.27.1"), &[("GOMODCACHE", "/m"), ("GOCACHE", "/b")]), scratch());
    let definition = json!({"id":"go","extractor":"go-example","inputs":{"goPath":FAKE_GO},
        "execution":{"environment":["GOMODCACHE","GOCACHE"],"maxOutputBytes":10}});
    let error = format!("{:#}", run_helper(&go.context(&root, definition), "packages", vec![]).unwrap_err());
    // Over the definition's limit, not a missing tool: `{"packages":[]}` is 15 bytes.
    assert!(error.contains("limit of 10 bytes") && !error.contains("install"), "{error}");
    assert!(error.contains("set execution.maxOutputBytes to at least 15"), "{error}");
    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn a_prebuilt_helper_runs_directly_with_the_mode() {
    let go = fake(Some("go1.24.0"), &[]);
    let definition = json!({"id":"go","extractor":"go-example","inputs":{"goHelperPath":"/opt/go-helper"}});
    let root = scratch();
    let output = run_helper(&go.context(&root, definition), "packages", vec!["./api/...".into()]).unwrap();
    assert_eq!(output, json!({"packages":[]}));
    let runs = go.runs.lock().unwrap();
    assert_eq!(runs.len(), 1, "no toolchain checks for a prebuilt helper");
    assert_eq!(
        runs[0].0,
        ["/opt/go-helper", "packages", "-dir", root.to_str().unwrap(), "./api/..."]
    );
    drop(runs);

    // A module below the root is the directory the helper loads.
    fs::create_dir_all(root.join("samples/golang-api")).unwrap();
    let definition = json!({"id":"go","extractor":"go-example",
        "inputs":{"goHelperPath":"/opt/go-helper","module":"samples/golang-api"}});
    run_helper(&go.context(&root, definition), "packages", vec!["./...".into()]).unwrap();
    let module = root.join("samples").join("golang-api");
    assert_eq!(go.runs.lock().unwrap()[1].0[3], module.to_str().unwrap());
    // A missing module directory fails rather than loading another.
    let definition = json!({"id":"go","extractor":"go-example","inputs":{"goHelperPath":"/opt/go-helper","module":"missing"}});
    assert!(run_helper(&go.context(&root, definition), "packages", vec!["./...".into()]).is_err());
    fs::remove_dir_all(&root).unwrap();
}
