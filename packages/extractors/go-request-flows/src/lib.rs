//! Go request flows: each HTTP route a Go module registers (net/http, chi, gorilla/mux, gin, echo and fiber), the
//! module functions its handler and middleware reach, and the storage and outside services those reach.
//!
//! Runs the shared Go helper's `flows` mode with the project's own Go toolchain: routes are found statically in the
//! type-checked program, and flows follow its call graph (static calls, function values referred to and interface
//! calls resolved over the module's own types) until they leave the module at a sink: `database/sql`, an ORM, Redis,
//! an HTTP or gRPC client, a cloud SDK or a queue. Nothing runs the application.
//!
//! Relationships are direct, never paths: routes call handlers and middleware, functions call functions, read and
//! write stores, call outside services and are gated by feature flags, so a change to one function's calls is one
//! changed relationship. Each package is a boundary around its drawn functions; one with a single caller in its own
//! package is folded into it. `inputs.detail: "packages"` draws each package as one component instead; the default
//! is always functions, however large the module, since a package graph hides the changes a comparison is for.

mod detail;

use anyhow::{Result, bail};
use projections_extractor_go_support::{module, package_sources, patterns, run_helper_with};
use projections_extractor_sdk::{Context, Descriptor, Trust, array, exported, extraction, object};
use serde_json::{Value, json};

pub const ID: &str = "go-request-flows";

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: "Go request flows",
        description: "The HTTP routes a Go module registers (net/http, chi, gorilla/mux, gin, echo, fiber), the module functions they call and the databases, caches, queues, outside services and feature flags those read, write, call or check",
        schema: "architecture/v0",
        renderer: "architecture",
        trust: Trust::WhenExecutingTools,
        access: projections_extractor_sdk::Access::Checkout,
        determinism: projections_extractor_sdk::Determinism::Environmental,
        inputs: json!({
            "module": "Module directory (holding go.mod), relative to the repository root; default the root",
            "patterns": "Go package patterns, relative to the module; default [\"./...\"]. Flows are followed only through the packages they match",
            "detail": "functions (the default) or packages: draw each package's entry functions, or only its packages, an overview in which a comparison shows only the relationships between packages that change",
            "flagChecks": "The module's own feature-flag checks, by name relative to the module (`internal/flags.(*Flags).Enabled`, `internal/flags.Enabled`): each function's first string parameter is the flag's key, so a call passing a constant there, also through the module's own wrappers, is gated by that flag",
            "goHelperPath": "Optional compatible helper executable",
            "goPath": "Go executable"
        }),
        template_inputs: None,
        // Go finds the user's module cache through HOME, or on Windows these. Type-checking a mid-size module with a
        // cold build cache takes longer than the default 30 s.
        template_execution: Some(
            json!({"environment": ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "GOPATH", "GOCACHE", "GOMODCACHE"]}),
        ),
        // Explore proposes it only for a module whose Go sources serve HTTP (see `serves_http`).
        detects: &["go.mod", "**/go.mod"],
    }
}

pub fn requires_trust(_inputs: &Value) -> bool {
    true
}

/// The files whose changes may change what it shows, given `inputs`: the module's Go sources its `patterns` match,
/// and its `go.mod`. Soft: they never limit what it reads.
pub fn relevance(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::*;

    let sources = package_sources(inputs);
    let mut patterns: Vec<&str> = sources.iter().map(String::as_str).collect();
    patterns.push("go.mod");
    under(&path(inputs, "module").unwrap_or_default(), &patterns)
}

/// The router packages whose import marks a Go source as serving HTTP.
const ROUTER_IMPORTS: [&str; 5] = [
    "\"github.com/go-chi/chi",
    "\"github.com/gorilla/mux\"",
    "\"github.com/gin-gonic/gin\"",
    "\"github.com/labstack/echo",
    "\"github.com/gofiber/fiber",
];

/// What a Go source registering net/http handlers calls.
const NET_HTTP_REGISTRATIONS: [&str; 4] = [".HandleFunc(", ".Handle(", "http.HandlerFunc(", "ServeMux"];

/// Whether Go `source` likely serves HTTP, cheaply, without parsing: it imports one of the router libraries the
/// extractor reads, or imports `net/http` and registers a handler. Explore proposes the extractor for a module with
/// such a source.
pub fn serves_http(source: &str) -> bool {
    if ROUTER_IMPORTS.iter().any(|import| source.contains(import)) {
        return true;
    }
    source.contains("\"net/http\"") && NET_HTTP_REGISTRATIONS.iter().any(|call| source.contains(call))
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

const LIMITATIONS: [&str; 5] = [
    "Routes are those registered with a constant path through net/http, chi, gorilla/mux, gin, echo or fiber; a path built at run time is shown as the expression in braces, and routes registered by reflection or from configuration aren't found.",
    "Router values are followed through variables, fields, parameters, results and interface methods without regard to order, so a router passed to the same function from two places gets both prefixes; middleware added with Use applies to every route of its router (below its prefix, for fiber), wherever it was registered.",
    "Flows follow static calls, function values the code refers to (a closure or method value is taken to run), interface calls resolved to every module type that implements the interface in the packages the serving main packages import, \
     and calls through a struct field, a package variable, a module function's parameter or a constructor's http.Handler result to everything the module stores, passes or returns there; \
     a call through a function-typed local reaches the module functions assigned to it, and other calls through locals, and reflection, aren't followed.",
    "A flow ends where it leaves the module at a known client library; the module's own packages are followed only where inputs.patterns matches them. An HTTP client call names the host of a constant URL among its arguments, or else of those the calling function spells, \
     or else of the one its package spells, and never a host on this machine (localhost, 127.0.0.1, ::1); a package whose name ends in test is test support and skipped.",
    "A function with one caller in its own package is folded into that caller; a call reads or writes a store by its client method's name (an unrecognized method only calls), and a feature flag is named only by a constant key; a package-level variable's initializer isn't followed.",
];

/// `inputs.flagChecks`: the module's own flag-check functions, by name.
fn flag_checks(inputs: &Value) -> Result<Vec<String>> {
    let Some(value) = inputs.get("flagChecks").filter(|value| !value.is_null()) else {
        return Ok(vec![]);
    };
    let names: Option<Vec<String>> = value.as_array().and_then(|items| {
        items
            .iter()
            .map(|item| item.as_str().filter(|name| !name.trim().is_empty()).map(str::to_owned))
            .collect()
    });
    match names {
        Some(names) => Ok(names),
        None => bail!("inputs.flagChecks must be a list of function names, such as [\"internal/flags.(*Flags).Enabled\"]"),
    }
}

pub fn collect(cx: &Context) -> Result<Value> {
    let d = cx.definition();
    let detail = detail::Detail::read(&d["inputs"])?;
    let module = module(d)?;
    let empty = || {
        Ok(extraction(
            "architecture/v0",
            vec![],
            vec![],
            Some(json!({"ecosystem": "go", "limitations": LIMITATIONS})),
        ))
    };
    // A revision without the module (before it was added) has no routes: the module's go.mod, or at the root a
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
        // `./pkg/...` and `./pkg` name a directory; a revision without it (before it was added) has no packages
        // there. Import paths aren't checked.
        let directory = pattern.strip_suffix("/...").unwrap_or(&pattern);
        let local = directory == "." || directory.starts_with("./");
        if !local || cx.subject_exists(&in_repository(directory))? {
            present.push(pattern);
        }
    }
    if present.is_empty() {
        let mut absent = empty()?;
        absent["presence"] = json!("absent");
        return Ok(absent);
    }
    let options = flag_checks(&d["inputs"])?
        .into_iter()
        .map(|name| format!("-flag-check={name}"))
        .collect();
    let model = exported(run_helper_with(cx, "flows", options, present)?, "architecture/v0")?;
    let mut entities = array(&model["entities"], "entities")?.clone();
    let mut relationships = array(&model["relationships"], "relationships")?.clone();
    let mut metadata = object(&model["metadata"], "Go helper metadata")?.clone();
    if metadata.get("ecosystem") != Some(&json!("go")) {
        bail!("The Go helper's `flows` mode must declare the `go` ecosystem");
    }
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
    if detail == detail::Detail::Packages {
        (entities, relationships) = detail::packages(entities, relationships);
    }
    metadata.insert("detail".into(), json!(detail.name()));
    // The extractor's own limitations, then what this extraction left out (a router reached too many ways).
    let mut limitations: Vec<Value> = LIMITATIONS.iter().map(|limitation| json!(limitation)).collect();
    if let Some(Value::Array(left_out)) = metadata.get("limitations") {
        limitations.extend(left_out.iter().cloned());
    }
    metadata.insert("limitations".into(), Value::Array(limitations));
    let mut extraction = extraction("architecture/v0", entities, relationships, Some(Value::Object(metadata)));
    extraction["presence"] = json!("present");
    Ok(extraction)
}

#[cfg(test)]
mod tests {
    use super::*;
    use projections_extractor_sdk::{Output, testing};
    use std::fs;
    use std::path::{Path, PathBuf};

    #[test]
    fn relevance_hints_are_the_modules_go_sources() {
        assert_eq!(relevance(&json!({})), ["**/*.go", "go.mod"]);
        assert_eq!(
            relevance(&json!({"module": "services/api", "patterns": ["./internal/..."]})),
            ["services/api/internal/**/*.go", "services/api/go.mod"]
        );
    }

    #[test]
    fn a_source_serves_http_when_it_imports_a_router_or_registers_a_handler() {
        assert!(serves_http("import \"github.com/go-chi/chi/v5\"\n"));
        assert!(serves_http("import (\n\t\"github.com/gin-gonic/gin\"\n)\n"));
        assert!(serves_http("import \"net/http\"\nfunc main() { http.HandleFunc(\"/\", index) }"));
        assert!(serves_http("import \"net/http\"\nvar mux = http.NewServeMux()"));
        // An HTTP client isn't a server.
        assert!(!serves_http(
            "import \"net/http\"\nfunc get() { http.Get(\"https://example.com\") }"
        ));
        assert!(!serves_http("package main\nfunc main() {}"));
    }

    fn scratch() -> PathBuf {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../target/go-request-flows-unit-tests")
            .join(format!(
                "{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst)
            ));
        fs::create_dir_all(&root).unwrap();
        // A module at the root, as most repositories have.
        fs::write(root.join("go.mod"), "module example.com/shop\n").unwrap();
        projections_extractor_sdk::canonical(&root).unwrap()
    }

    /// The helper's output for a route whose handler calls the store, which reaches PostgreSQL.
    fn model() -> Value {
        let function = |id: &str, kind: &str, label: &str| {
            json!({"id": id, "kind": kind, "label": label, "data": {"function": id},
                "evidence": [{"kind": "source", "source": "internal/api/items.go", "location": {"line": 3}}]})
        };
        let relationship =
            |kind: &str, from: &str, to: &str| json!({"id": format!("{kind}:{from}->{to}"), "kind": kind, "from": from, "to": to});
        json!({"protocolVersion": 0, "schema": "architecture/v0",
            "entities": [
                {"id": "route:GET /items", "kind": "route", "label": "GET /items", "data": {"method": "GET", "path": "/items"}},
                {"id": "package:example.com/shop/api", "kind": "package", "label": "api", "data": {}},
                {"id": "package:example.com/shop/store", "kind": "package", "label": "store", "data": {}},
                function("func:api.list", "handler", "list"),
                function("func:store.List", "function", "List"),
                {"id": "sink:database:postgresql", "kind": "database", "label": "PostgreSQL", "data": {"clients": ["database/sql"]}}
            ],
            "relationships": [
                relationship("calls", "route:GET /items", "func:api.list"),
                relationship("calls", "func:api.list", "func:store.List"),
                relationship("calls", "func:store.List", "sink:database:postgresql"),
                relationship("contains", "package:example.com/shop/api", "func:api.list"),
                relationship("contains", "package:example.com/shop/store", "func:store.List")
            ],
            "metadata": {"ecosystem": "go", "module": "example.com/shop", "frameworks": ["chi"]}})
    }

    fn collect_with(root: &Path, inputs: Value) -> Result<Value> {
        let mut inputs = inputs;
        inputs["goHelperPath"] = json!("/opt/go-helper");
        let definition = json!({"id": ID, "extractor": ID, "inputs": inputs});
        let cx = testing::trusted(root, definition).with_tools(move |call| {
            assert_eq!(call.argv[1], "flows");
            Ok(Output {
                stdout: model().to_string(),
                stderr: String::new(),
            })
        });
        collect(&cx).and_then(|extraction| cx.finish(extraction))
    }

    #[test]
    fn functions_are_drawn_in_their_packages_and_sources_named_from_the_root() {
        let root = scratch();
        fs::create_dir_all(root.join("services/shop")).unwrap();
        fs::write(root.join("services/shop/go.mod"), "module example.com/shop\n").unwrap();
        let extraction = collect_with(&root, json!({"module": "services/shop"})).unwrap();
        assert_eq!(extraction["presence"], "present");
        assert_eq!(extraction["metadata"]["detail"], "functions");
        let handler = extraction["entities"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entity| entity["id"] == "func:api.list")
            .unwrap();
        assert_eq!(handler["evidence"][0]["source"], "services/shop/internal/api/items.go");

        // A revision without the module has no routes.
        let extraction = collect_with(&root, json!({"module": "services/billing"})).unwrap();
        assert_eq!(extraction["entities"], json!([]));
        assert_eq!(extraction["presence"], "absent");
        fs::remove_dir_all(&root).unwrap();
    }

    /// A comparison whose base revision predates the root go.mod shows the routes as added, rather than failing to load
    /// a module that isn't there; a workspace's go.work is enough at the root.
    #[test]
    fn a_revision_without_the_root_module_has_no_routes() {
        let root = scratch();
        fs::remove_file(root.join("go.mod")).unwrap();
        let extraction = collect_with(&root, json!({})).unwrap();
        assert_eq!(extraction["entities"], json!([]));
        assert_eq!(extraction["presence"], "absent");
        fs::write(root.join("go.work"), "go 1.24\n").unwrap();
        assert_eq!(collect_with(&root, json!({})).unwrap()["presence"], "present");
        fs::remove_dir_all(&root).unwrap();
    }

    /// A large module is still drawn function by function: drawn by package, a comparison of two revisions that change
    /// which functions call what would show no change at all.
    #[test]
    fn a_large_module_keeps_function_detail() {
        let root = scratch();
        let mut large = model();
        for index in 0..500 {
            let id = format!("func:api.helper{index}");
            large["entities"]
                .as_array_mut()
                .unwrap()
                .push(json!({"id": id, "kind": "function", "label": "helper"}));
            large["relationships"].as_array_mut().unwrap().push(json!({
                "id": format!("contains:package:example.com/shop/api->{id}"), "kind": "contains",
                "from": "package:example.com/shop/api", "to": id}));
        }
        let definition = json!({"id": ID, "extractor": ID, "inputs": {"goHelperPath": "/opt/go-helper"}});
        let cx = testing::trusted(&root, definition).with_tools(move |_| {
            Ok(Output {
                stdout: large.to_string(),
                stderr: String::new(),
            })
        });
        let extraction = collect(&cx).unwrap();
        assert_eq!(extraction["metadata"]["detail"], "functions");
        assert!(extraction["entities"].as_array().unwrap().len() > 500);
        assert!(collect_with(&root, json!({"detail": "auto"})).is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    /// What the helper reports this extraction left out follows the extractor's own limitations.
    #[test]
    fn the_helpers_limitations_follow_the_extractors() {
        let root = scratch();
        let mut reported = model();
        reported["metadata"]["limitations"] = json!(["A router mounted at /p0 and 16 other ways is drawn at its first 16."]);
        let definition = json!({"id": ID, "extractor": ID, "inputs": {"goHelperPath": "/opt/go-helper"}});
        let cx = testing::trusted(&root, definition).with_tools(move |_| {
            Ok(Output {
                stdout: reported.to_string(),
                stderr: String::new(),
            })
        });
        let limitations = collect(&cx).unwrap()["metadata"]["limitations"].clone();
        assert_eq!(limitations.as_array().unwrap().len(), LIMITATIONS.len() + 1);
        assert_eq!(limitations[0], LIMITATIONS[0]);
        assert_eq!(
            limitations[LIMITATIONS.len()],
            "A router mounted at /p0 and 16 other ways is drawn at its first 16."
        );
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn flag_checks_reach_the_helper_as_options_before_the_patterns() {
        let root = scratch();
        let definition = json!({"id": ID, "extractor": ID, "inputs": {
            "goHelperPath": "/opt/go-helper", "flagChecks": ["internal/flags.(*Flags).Enabled"]}});
        let cx = testing::trusted(&root, definition).with_tools(move |call| {
            assert_eq!(call.argv[4..], ["-flag-check=internal/flags.(*Flags).Enabled", "./..."]);
            Ok(Output {
                stdout: model().to_string(),
                stderr: String::new(),
            })
        });
        collect(&cx).unwrap();
        for invalid in [json!("internal/flags.Enabled"), json!([""]), json!([3])] {
            assert!(collect_with(&root, json!({"flagChecks": invalid})).is_err());
        }
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn packages_detail_draws_each_package_as_one_component() {
        let root = scratch();
        let extraction = collect_with(&root, json!({"detail": "packages"})).unwrap();
        assert_eq!(extraction["metadata"]["detail"], "packages");
        let ids: Vec<&str> = extraction["entities"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entity| entity["id"].as_str().unwrap())
            .collect();
        assert_eq!(
            ids,
            [
                "package:example.com/shop/api",
                "package:example.com/shop/store",
                "route:GET /items",
                "sink:database:postgresql"
            ]
        );
        let edges: Vec<(&str, &str)> = extraction["relationships"]
            .as_array()
            .unwrap()
            .iter()
            .map(|relationship| (relationship["from"].as_str().unwrap(), relationship["to"].as_str().unwrap()))
            .collect();
        assert_eq!(
            edges,
            [
                ("package:example.com/shop/api", "package:example.com/shop/store"),
                ("package:example.com/shop/store", "sink:database:postgresql"),
                ("route:GET /items", "package:example.com/shop/api"),
            ]
        );
        assert!(collect_with(&root, json!({"detail": "files"})).is_err());
        fs::remove_dir_all(&root).unwrap();
    }
}
