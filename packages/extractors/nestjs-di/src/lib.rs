//! NestJS providers, their modules and the dependency graph NestJS resolves,
//! read through the application's own `@nestjs/core` in preview mode.
//!
//! Runs in the Node helper shipped with Projections (`../typescript-support`),
//! which loads the application with the repository's own TypeScript compiler.

use anyhow::Result;
use projections_extractor_sdk::{Context, Descriptor, Trust, exported, input, read_json};
use serde_json::{Value, json};

pub const ID: &str = "nestjs-di";

const SCHEMA: &str = "architecture/v0";

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: "NestJS dependency injection",
        description: "NestJS modules, providers and the dependency graph the application's own container resolves",
        schema: SCHEMA,
        renderer: "dependency-injection",
        trust: Trust::WhenExecutingTools,
        access: projections_extractor_sdk::Access::Checkout,
        determinism: projections_extractor_sdk::Determinism::Environmental,
        inputs: json!({"entry":"Bootstrap file calling NestFactory; default src/main.ts or the one file that does","module":"Root module as <file>#<class>, instead of the bootstrap file's","tsconfig":"tsconfig.json path; default the nearest to the root module","include":"application (default: application modules and the framework providers they inject) or all","snapshot":"Pre-exported DI state"}),
        template_inputs: None,
        template_execution: None,
        detects: &["**/*.module.ts"],
    }
}

pub fn requires_trust(inputs: &Value) -> bool {
    inputs.get("snapshot").is_none()
}

/// The files whose changes may change what it shows, given `inputs`: its default relevance hints, globs relative to the
/// project ([`projections_extractor_sdk::relevance`]). Soft: they never limit what it reads.
pub fn relevance(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::*;

    let snapshot = named(inputs, &["snapshot"]);
    if !snapshot.is_empty() {
        return snapshot;
    }
    // The container is built from the modules, providers and services the root module reaches, anywhere in the
    // application, not only beside its bootstrap file: so the application's whole directory, its tsconfig's, else the
    // one holding its bootstrap file's or root module's `src`.
    let directories = match path(inputs, "tsconfig") {
        Some(tsconfig) => vec![parent(&tsconfig)],
        None => {
            let module = path(inputs, "module").map(|module| module.rsplit_once('#').map_or(module.clone(), |(file, _)| file.to_owned()));
            let files: Vec<String> = [path(inputs, "entry"), module].into_iter().flatten().collect();
            outermost(files.iter().map(|file| application(file)).collect())
        }
    };
    let directories = if directories.is_empty() {
        vec![".".to_owned()]
    } else {
        directories
    };
    directories
        .iter()
        .flat_map(|directory| under(directory, &["**/*.ts", "**/package.json", "**/tsconfig*.json"]))
        .collect()
}

/// The directory of the application whose source `file` is: the one holding the last `src` directory on its path
/// (`server` for `server/src/workers/api.ts`, the project for `src/main.ts`), as a NestJS application keeps its
/// sources in `src`; else the file's own directory.
fn application(file: &str) -> String {
    let directories: Vec<&str> = file.split('/').collect();
    let directories = &directories[..directories.len() - 1];
    match directories.iter().rposition(|directory| *directory == "src") {
        Some(0) => ".".to_owned(),
        Some(at) => directories[..at].join("/"),
        None => projections_extractor_sdk::relevance::parent(file),
    }
}

/// `directories` without those inside another, or repeated, in order: the project alone when it is among them.
fn outermost(directories: Vec<String>) -> Vec<String> {
    if directories.iter().any(|directory| directory == ".") {
        return vec![".".to_owned()];
    }
    let inside = |directory: &String, other: &String| directory.starts_with(&format!("{other}/"));
    let mut kept: Vec<String> = Vec::new();
    for directory in &directories {
        if !kept.contains(directory) && !directories.iter().any(|other| inside(directory, other)) {
            kept.push(directory.clone());
        }
    }
    kept
}

/// The programs this extractor runs with `inputs`, which `projections doctor` and `explore` check are installed.
pub fn programs(inputs: &Value) -> Vec<projections_extractor_sdk::Program> {
    if inputs.get("snapshot").is_some() {
        return Vec::new();
    }
    vec![projections_extractor_sdk::Program::fixed(
        "node",
        projections_extractor_typescript_support::INSTALL_NODE,
    )]
}

/// The vocabulary every extraction declares, defined in `docs/models/dependency-injection-model.md`.
pub const VOCABULARY: &str = "dependency-injection/v0";

pub fn collect(cx: &Context) -> Result<Value> {
    let mut extraction = extract(cx)?;
    extraction["vocabularies"] = json!([VOCABULARY]);
    Ok(extraction)
}

fn extract(cx: &Context) -> Result<Value> {
    let (root, definition) = (cx.root(), cx.definition());
    if definition["inputs"].get("snapshot").is_some() {
        let snapshot = input(definition, "snapshot", None)?;
        // A revision without the snapshot (before it was added) has no services.
        if !cx.subject_exists(snapshot)? {
            return Ok(projections_extractor_sdk::extraction(SCHEMA, vec![], vec![], None));
        }
        return exported(read_json(root, snapshot)?, SCHEMA);
    }
    // Loading the root module runs the application's decorators, module factories
    // and import-time code.
    cx.require_trust()?;
    // A revision without the declared bootstrap file, root module or configuration
    // (before the application was added) has no services: it is absent, whichever
    // of them is missing.
    let inputs = &definition["inputs"];
    let module = inputs["module"]
        .as_str()
        .map(|module| module.rsplit_once('#').map_or(module, |(file, _)| file));
    for declared in [inputs["entry"].as_str(), module, inputs["tsconfig"].as_str()]
        .into_iter()
        .flatten()
    {
        if !cx.subject_exists(declared)? {
            let mut absent = projections_extractor_sdk::extraction(SCHEMA, vec![], vec![], None);
            absent["presence"] = json!("absent");
            return Ok(absent);
        }
    }
    let mut extraction = projections_extractor_typescript_support::node_helper(cx)?;
    extraction["presence"] = json!("present");
    Ok(extraction)
}

#[cfg(test)]
mod tests {
    use super::*;
    use projections_extractor_sdk::testing;

    fn fixtures() -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
    }

    #[test]
    fn its_relevance_is_the_whole_application_its_root_module_reaches() {
        let sources =
            |directory: &str| projections_extractor_sdk::relevance::under(directory, &["**/*.ts", "**/package.json", "**/tsconfig*.json"]);
        assert_eq!(relevance(&json!({})), sources("."));
        assert_eq!(relevance(&json!({"entry": "src/main.ts"})), sources("."));
        assert_eq!(relevance(&json!({"entry": "apps/api/src/main.ts"})), sources("apps/api"));
        // A bootstrap file below the application's `src` still names the whole application, whose modules, providers
        // and services sit beside its directory, not in it.
        assert_eq!(relevance(&json!({"entry": "server/src/workers/api.ts"})), sources("server"));
        assert_eq!(relevance(&json!({"entry": "src/workers/api.ts"})), sources("."));
        // Without a `src`, the bootstrap file's own directory.
        assert_eq!(relevance(&json!({"entry": "tools/bootstrap.ts"})), sources("tools"));
        // The root module names the application too, each directory once.
        assert_eq!(
            relevance(&json!({"entry": "server/src/workers/api.ts", "module": "server/src/app.module.ts#AppModule"})),
            sources("server")
        );
        assert_eq!(
            relevance(&json!({"entry": "apps/api/src/main.ts", "module": "libs/core/src/core.module.ts#CoreModule"})),
            [sources("apps/api"), sources("libs/core")].concat()
        );
        // A tsconfig names the application's directory; a snapshot is all it reads.
        assert_eq!(
            relevance(&json!({"entry": "server/src/workers/api.ts", "tsconfig": "server/tsconfig.json"})),
            sources("server")
        );
        assert_eq!(relevance(&json!({"snapshot": "nestjs.json"})), ["nestjs.json"]);
    }

    #[test]
    fn loading_the_application_requires_trust() {
        let definition = json!({"id":"services","extractor":ID,"inputs":{}});
        let error = format!("{:#}", collect(&testing::context(&fixtures(), definition.clone())).unwrap_err());
        assert!(error.contains("pass --trust"), "{error}");
        assert!(requires_trust(&definition["inputs"]));
    }

    #[test]
    fn a_pre_exported_snapshot_needs_no_trust_or_node() {
        let definition = json!({"id":"services","extractor":ID,"inputs":{"snapshot":"nestjs.json"}});
        assert!(!requires_trust(&definition["inputs"]));
        let state = collect(&testing::context(&fixtures(), definition)).unwrap();
        assert!(
            state["entities"]
                .as_array()
                .unwrap()
                .iter()
                .any(|entity| entity["kind"] == "registration")
        );
    }
}
