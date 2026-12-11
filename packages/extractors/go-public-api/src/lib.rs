//! Go public API from go/types.
//!
//! Runs the shared Go helper's `api` mode with the project's own Go toolchain:
//! every exported package-level declaration of the importable matched packages,
//! with method sets and selectable fields, and the contract facts apidiff's
//! compatibility rules inspect. The helper uses only the Go standard library.

use anyhow::{Result, ensure};
use projections_extractor_go_support::{module, patterns, run_helper};
use projections_extractor_sdk::{Context, Descriptor, Trust, array, exported, extraction, object};
use serde_json::{Value, json};

pub const ID: &str = "go-public-api";

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: "Go public API",
        description: "go/types exported declarations, method sets and fields",
        schema: "api/v0",
        renderer: "api",
        trust: Trust::WhenExecutingTools,
        access: projections_extractor_sdk::Access::Checkout,
        determinism: projections_extractor_sdk::Determinism::Environmental,
        inputs: json!({
            "module": "Module directory (holding go.mod), relative to the repository root; default the root",
            "patterns": "Go package patterns, relative to the module; default [\"./...\"]",
            "goHelperPath": "Optional compatible helper executable",
            "goPath": "Go executable"
        }),
        template_inputs: None,
        // Go finds the user's module cache through HOME, or on Windows these. Type-checking a mid-size module with a
        // cold build cache takes longer than the default 30 s.
        template_execution: Some(
            json!({"environment": ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "GOPATH", "GOCACHE", "GOMODCACHE"]}),
        ),
        detects: &["go.mod", "**/go.mod"],
    }
}

pub fn requires_trust(_inputs: &Value) -> bool {
    true
}

/// The files whose changes may change what it shows, given `inputs`: its default relevance hints, globs relative to the
/// project ([`projections_extractor_sdk::relevance`]). Soft: they never limit what it reads.
pub fn relevance(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::*;

    let sources = projections_extractor_go_support::package_sources(inputs);
    let mut patterns: Vec<&str> = sources.iter().map(String::as_str).collect();
    patterns.push("go.mod");
    under(&path(inputs, "module").unwrap_or_default(), &patterns)
}

/// The programs this extractor runs with `inputs`, which `projections doctor` and `explore` check are installed.
pub fn programs(inputs: &Value) -> Vec<projections_extractor_sdk::Program> {
    // A prebuilt helper runs instead of `go run` of the shipped one.
    if let Some(helper) = inputs.get("goHelperPath").and_then(Value::as_str) {
        return vec![projections_extractor_sdk::Program {
            input: Some("goHelperPath"),
            ..projections_extractor_sdk::Program::fixed(
                helper,
                "build the Go helper inputs.goHelperPath names, or remove inputs.goHelperPath to run the shipped helper with go",
            )
        }];
    }
    vec![projections_extractor_sdk::Program::named(
        inputs,
        "goPath",
        "go",
        "install Go (https://go.dev/doc/install)",
    )]
}

pub fn collect(cx: &Context) -> Result<Value> {
    let d = cx.definition();
    let module = module(d)?;
    let empty = || Ok(extraction("api/v0", vec![], vec![], Some(json!({"ecosystem": "go"}))));
    // A revision without the module (before it was added) has no API: the module's go.mod, or at the root a
    // go.work, says it is there.
    let manifest = match &module {
        Some(module) => format!("{module}/go.mod"),
        None => "go.mod".to_owned(),
    };
    if !cx.subject_exists(&manifest)? && (module.is_some() || !cx.subject_exists("go.work")?) {
        return empty();
    }
    // A path relative to the module, relative to the repository instead.
    let in_repository = |relative: &str| match &module {
        Some(module) if relative == "." => module.clone(),
        Some(module) => format!("{module}/{}", relative.trim_start_matches("./")),
        None => relative.to_owned(),
    };
    let mut present = vec![];
    for pattern in patterns(d)? {
        // `./pkg/...` and `./pkg` name a directory; a revision without it (before it
        // was added) has no packages there. Import paths aren't checked.
        let directory = pattern.strip_suffix("/...").unwrap_or(&pattern);
        let local = directory == "." || directory.starts_with("./");
        if !local || cx.subject_exists(&in_repository(directory))? {
            present.push(pattern);
        }
    }
    // None of the selected packages is there: the API is absent, even in a module that is.
    if present.is_empty() {
        let mut absent = empty()?;
        absent["presence"] = json!("absent");
        return Ok(absent);
    }
    let model = exported(run_helper(cx, "api", present)?, "api/v0")?;
    let mut entities = array(&model["entities"], "entities")?.clone();
    // The helper names source files relative to the module it loaded.
    if module.is_some() {
        for evidence in entities
            .iter_mut()
            .filter_map(|entity| entity.get_mut("evidence").and_then(Value::as_array_mut))
        {
            for item in evidence {
                if let Some(source) = item["source"].as_str() {
                    item["source"] = json!(in_repository(source));
                }
            }
        }
    }
    ensure!(
        entities.iter().all(|entity| entity["data"]["signature"].is_string()),
        "Every Go API declaration must have `data.signature`"
    );
    let metadata = object(&model["metadata"], "Go helper metadata")?.clone();
    ensure!(
        metadata.get("ecosystem") == Some(&json!("go")),
        "The Go helper's `api` mode must declare the `go` ecosystem"
    );
    // Present, though import-path patterns aren't checked and some local ones may be missing.
    let mut extraction = extraction(
        "api/v0",
        entities,
        array(&model["relationships"], "relationships")?.clone(),
        Some(Value::Object(metadata)),
    );
    extraction["presence"] = json!("present");
    Ok(extraction)
}

#[cfg(test)]
mod tests {
    use super::*;
    use projections_extractor_sdk::{Output, testing};
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, Mutex};

    #[test]
    fn relevance_hints_follow_the_package_patterns() {
        assert_eq!(relevance(&json!({})), ["**/*.go", "go.mod"]);
        assert_eq!(relevance(&json!({"patterns": ["./api"]})), ["api/*.go", "go.mod"]);
        assert_eq!(
            relevance(&json!({"module": "server", "patterns": ["./client/...", ".", "./client/..."]})),
            ["server/client/**/*.go", "server/*.go", "server/go.mod"]
        );
        // An import path may name any package, and `./...` names them all.
        assert_eq!(
            relevance(&json!({"patterns": ["./api", "example.com/app/sdk"]})),
            ["**/*.go", "go.mod"]
        );
        assert_eq!(relevance(&json!({"patterns": ["./..."]})), ["**/*.go", "go.mod"]);
    }

    fn scratch() -> PathBuf {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../target/go-public-api-unit-tests")
            .join(format!(
                "{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst)
            ));
        fs::create_dir_all(&root).unwrap();
        projections_extractor_sdk::canonical(&root).unwrap()
    }

    /// Collects with `inputs` and a prebuilt helper that reports one declaration in
    /// `ledger.go`; returns the extraction (or error) and the helper's `-dir`.
    fn collect_with(root: &Path, inputs: Value) -> (Result<Value>, Option<String>) {
        let mut inputs = inputs;
        inputs["goHelperPath"] = json!("/opt/go-helper");
        let definition = json!({"id": ID, "extractor": ID, "inputs": inputs});
        let directory = Arc::new(Mutex::new(None));
        let seen = directory.clone();
        let cx = testing::trusted(root, definition).with_tools(move |call| {
            *seen.lock().unwrap() = Some(call.argv[3].clone());
            let entity = json!({"id": "go:example.com/ledger.New", "kind": "function", "label": "New",
                "data": {"signature": "func New() *Ledger", "contract": {}}, "confidence": "authoritative",
                "evidence": [{"kind": "source", "source": "ledger.go", "location": {"line": 3}}]});
            let package = json!({"id": "go:example.com/ledger", "kind": "package", "label": "ledger",
                "data": {"signature": "package ledger", "contract": {}}, "confidence": "authoritative"});
            let model = json!({"protocolVersion": 0, "schema": "api/v0", "entities": [entity, package], "relationships": [],
                "metadata": {"ecosystem": "go"}});
            Ok(Output {
                stdout: model.to_string(),
                stderr: String::new(),
            })
        });
        let result = collect(&cx).and_then(|extraction| cx.finish(extraction));
        let directory = directory.lock().unwrap().clone();
        (result, directory)
    }

    #[test]
    fn a_module_below_the_root_is_loaded_and_its_sources_named_from_the_root() {
        let root = scratch();
        fs::create_dir_all(root.join("samples/golang-api")).unwrap();
        fs::write(root.join("samples/golang-api/go.mod"), "module example.com/ledger\n").unwrap();
        let (extraction, directory) = collect_with(&root, json!({"module": "./samples/golang-api/"}));
        let extraction = extraction.unwrap();
        assert_eq!(directory.as_deref(), root.join("samples").join("golang-api").to_str());
        assert_eq!(extraction["entities"][0]["evidence"][0]["source"], "samples/golang-api/ledger.go");
        // A declaration without evidence gains none.
        assert!(extraction["entities"][1].get("evidence").is_none());
        assert_eq!(extraction["presence"], "present");

        // Patterns are relative to the module; one naming a directory it lacks matches nothing.
        let (extraction, directory) = collect_with(&root, json!({"module": "samples/golang-api", "patterns": ["./api/..."]}));
        let extraction = extraction.unwrap();
        assert_eq!(directory, None);
        assert_eq!(extraction["entities"], json!([]));
        assert_eq!(extraction["missingInputs"], json!(["samples/golang-api/api"]));
        assert_eq!(extraction["presence"], "absent");

        // A revision without the module has no API.
        let (extraction, directory) = collect_with(&root, json!({"module": "services/ledger"}));
        let extraction = extraction.unwrap();
        assert_eq!(directory, None);
        assert_eq!(extraction["entities"], json!([]));
        assert_eq!(extraction["missingInputs"], json!(["services/ledger/go.mod"]));
        assert_eq!(extraction["presence"], "absent");

        // The module must stay inside the repository.
        for outside in ["..", "../other", "/tmp"] {
            let (extraction, directory) = collect_with(&root, json!({"module": outside}));
            assert!(extraction.is_err(), "{outside}");
            assert_eq!(directory, None);
        }
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn without_a_module_the_root_is_loaded() {
        let root = scratch();
        // A revision before the root module was added has no API, rather than failing to load it.
        let (extraction, directory) = collect_with(&root, json!({}));
        assert_eq!(directory, None);
        let extraction = extraction.unwrap();
        assert_eq!(extraction["entities"], json!([]));
        assert_eq!(extraction["presence"], "absent");
        // A workspace's go.work is enough at the root.
        fs::write(root.join("go.work"), "go 1.24\n").unwrap();
        let (extraction, directory) = collect_with(&root, json!({}));
        assert_eq!(directory.as_deref(), root.to_str());
        assert_eq!(extraction.unwrap()["presence"], "present");
        fs::remove_file(root.join("go.work")).unwrap();

        fs::write(root.join("go.mod"), "module example.com/ledger\n").unwrap();
        let (extraction, directory) = collect_with(&root, json!({}));
        assert_eq!(directory.as_deref(), root.to_str());
        let extraction = extraction.unwrap();
        assert_eq!(extraction["entities"][0]["evidence"][0]["source"], "ledger.go");
        assert_eq!(extraction["presence"], "present");
        // An import path isn't checked, so a pattern of one is taken as present.
        let (extraction, _) = collect_with(&root, json!({"patterns": ["example.com/ledger", "./missing"]}));
        let extraction = extraction.unwrap();
        assert_eq!(extraction["presence"], "present");
        assert_eq!(extraction["missingInputs"], json!(["missing"]));
        fs::remove_dir_all(&root).unwrap();
    }
}
