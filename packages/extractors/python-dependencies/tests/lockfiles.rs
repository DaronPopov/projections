//! Each fixture's lockfile was written by the package manager itself
//! (`tests/fixtures/lock.mjs`); regenerate the golden extractions with
//! `PROJECTIONS_UPDATE_GOLDEN=1 cargo test -p projections-extractor-python-dependencies`.

use projections_extractor_python_dependencies::collect;
use projections_extractor_sdk::repository_files;
use projections_extractor_sdk::testing::{self, golden};
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(name)
        .canonicalize()
        .unwrap()
}

fn extract(root: &Path, inputs: Value) -> anyhow::Result<Value> {
    let files = repository_files(root).unwrap();
    let definition = json!({"id":"python","extractor":"python-dependencies","inputs":inputs});
    collect(&testing::context(root, definition).with_files(files))
}

fn manager(name: &str) -> Value {
    let root = fixture(name);
    let extraction = extract(&root, json!({})).unwrap();
    golden(&root.parent().unwrap().join(format!("{name}.expected.json")), &extraction);
    extraction
}

fn entity<'a>(extraction: &'a Value, id: &str) -> &'a Value {
    extraction["entities"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["id"] == id)
        .unwrap_or_else(|| panic!("missing {id}"))
}

fn has_entity(extraction: &Value, id: &str) -> bool {
    extraction["entities"].as_array().unwrap().iter().any(|e| e["id"] == id)
}

/// The relationship from `from` to `to`, of `kind`.
fn edge<'a>(extraction: &'a Value, from: &str, kind: &str, to: &str) -> &'a Value {
    extraction["relationships"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["from"] == from && e["kind"] == kind && e["to"] == to)
        .unwrap_or_else(|| panic!("missing {from} {kind} {to}"))
}

/// A scratch directory holding `files`.
fn scratch(name: &str, files: &[(&str, &str)]) -> PathBuf {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../target/python-dependencies-tests")
        .join(format!("{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    for (file, text) in files {
        let path = root.join(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }
    root.canonicalize().unwrap()
}

#[test]
fn a_uv_workspace_is_its_members_and_what_uv_locked_for_them() {
    let extraction = manager("uv-workspace");
    assert_eq!(extraction["metadata"]["manager"], "uv");
    assert_eq!(extraction["metadata"]["lockfile"], "uv.lock");
    assert_eq!(extraction["metadata"]["unresolved"], json!([]));
    // The root and the members `packages/*` selects; `exclude` leaves the legacy package out.
    for (id, label, path) in [
        ("project:harbor", "harbor", "."),
        ("project:harbor-api", "harbor-api", "packages/api"),
        ("project:harbor-core", "Harbor_Core", "packages/core"),
    ] {
        let project = entity(&extraction, id);
        assert_eq!(
            (project["kind"].as_str(), project["label"].as_str()),
            (Some("project"), Some(label))
        );
        assert_eq!(project["data"]["path"], path);
    }
    assert!(!has_entity(&extraction, "project:harbor-legacy"));
    // Members depend on each other as projects, labelled with the declared specifier.
    let api = edge(&extraction, "project:harbor", "dependencies", "project:harbor-api");
    assert_eq!(api["data"]["resolved"], "0.3.0");
    let httpx = edge(&extraction, "project:harbor-api", "dependencies", "package:httpx");
    assert_eq!(httpx["label"], ">=0.27,<1");
    assert_eq!(httpx["data"]["extras"], json!(["http2"]));
    // The extra httpx is asked for is followed: h2 is in the graph through it.
    let h2 = edge(&extraction, "package:httpx", "optionalDependencies", "package:h2");
    assert_eq!(h2["data"]["extra"], "http2");
    assert_eq!(h2["id"], r#"dependency:["package:httpx","optionalDependencies","http2","h2"]"#);
    // A member's extra and the root's dependency groups (one including the other) are declarations.
    assert_eq!(
        edge(&extraction, "project:harbor-api", "optionalDependencies", "package:rich")["data"]["extra"],
        "cli"
    );
    for group in ["dev", "test"] {
        let pytest = extraction["relationships"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["from"] == "project:harbor" && e["to"] == "package:pytest" && e["data"]["group"] == group);
        assert!(pytest.is_some(), "pytest in {group}");
    }
    // Markers are recorded, not evaluated.
    assert_eq!(
        edge(&extraction, "project:harbor", "dependencies", "package:tomli")["data"]["marker"],
        "python_full_version < '3.11'"
    );
    // Versions are data, never identity.
    assert!(entity(&extraction, "package:httpx")["data"]["version"].is_string());
}

#[test]
fn a_poetry_project_is_read_from_its_manifest_and_poetry_lock() {
    let extraction = manager("poetry");
    assert_eq!(extraction["metadata"]["manager"], "poetry");
    assert_eq!(entity(&extraction, "project:ledger")["data"]["version"], "2.1.0");
    // Poetry's python constraint is no package.
    assert!(!has_entity(&extraction, "package:python"));
    let httpx = edge(&extraction, "project:ledger", "dependencies", "package:httpx");
    assert_eq!(
        (httpx["label"].as_str(), &httpx["data"]["extras"]),
        (Some(">=0.27"), &json!(["socks"]))
    );
    // httpx's optional socksio is installed for the socks extra the project asks for, and only it.
    assert_eq!(
        edge(&extraction, "package:httpx", "optionalDependencies", "package:socksio")["data"]["extra"],
        "socks"
    );
    assert_eq!(
        edge(&extraction, "project:ledger", "optionalDependencies", "package:psycopg")["data"]["extra"],
        "postgres"
    );
    assert_eq!(
        edge(&extraction, "project:ledger", "devDependencies", "package:pytest")["data"]["group"],
        "test"
    );
    assert!(edge(&extraction, "package:pytest", "dependencies", "package:pluggy")["label"].is_string());
}

#[test]
fn a_pdm_project_folds_each_locked_extra_into_its_package() {
    let extraction = manager("pdm");
    assert_eq!(extraction["metadata"]["manager"], "pdm");
    assert_eq!(
        edge(&extraction, "package:httpx", "optionalDependencies", "package:h2")["data"]["extra"],
        "http2"
    );
    // The extra's own entry depends on httpx itself, which is no dependency.
    assert!(
        !extraction["relationships"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["from"] == "package:httpx" && e["to"] == "package:httpx")
    );
    edge(&extraction, "project:beacon", "optionalDependencies", "package:rich");
    edge(&extraction, "project:beacon", "devDependencies", "package:pytest");
}

#[test]
fn requirements_files_pin_direct_dependencies_and_via_annotations_add_the_graph() {
    let extraction = manager("requirements");
    let metadata = &extraction["metadata"];
    assert_eq!(metadata["manager"], "requirements");
    assert_eq!(metadata["lockfile"], Value::Null);
    assert_eq!(metadata["requirements"], json!(["requirements.txt", "requirements-dev.txt"]));
    assert_eq!(
        metadata["skipped"],
        json!([["requirements-dev.txt", "ruff>=0.6"], ["requirements-dev.txt", "-e ."]])
    );
    assert_eq!(entity(&extraction, "project-root")["label"], "(project root)");
    // `# via -r requirements.in` pins are direct; what they pull in is transitive.
    let fastapi = edge(&extraction, "project-root", "dependencies", "package:fastapi");
    assert_eq!(fastapi["data"]["file"], "requirements.txt");
    assert!(fastapi["label"].as_str().unwrap().starts_with("=="));
    edge(&extraction, "package:fastapi", "dependencies", "package:starlette");
    assert!(
        !extraction["relationships"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["from"] == "project-root" && e["to"] == "package:starlette")
    );
    // A hand-written file without annotations is direct throughout.
    assert_eq!(
        edge(&extraction, "project-root", "dependencies", "package:pytest")["data"]["file"],
        "requirements-dev.txt"
    );
}

#[test]
fn a_revision_without_a_python_project_has_no_packages() {
    let root = scratch("empty", &[("README.md", "nothing here\n")]);
    let extraction = extract(&root, json!({})).unwrap();
    assert_eq!(extraction["entities"], json!([]));
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn without_a_lockfile_declarations_keep_their_ranges() {
    let root = scratch(
        "unlocked",
        &[(
            "app/pyproject.toml",
            "[project]\nname = \"app\"\ndependencies = [\"httpx>=0.27\"]\n",
        )],
    );
    let extraction = extract(&root, json!({"root": "app"})).unwrap();
    let httpx = edge(&extraction, "project:app", "dependencies", "package:httpx");
    assert_eq!(httpx["label"], ">=0.27");
    assert_eq!(httpx["data"].get("resolved"), None);
    assert_eq!(extraction["metadata"]["manager"], Value::Null);
    assert!(
        extraction["metadata"]["limitations"][0]
            .as_str()
            .unwrap()
            .starts_with("No lockfile")
    );
    assert_eq!(entity(&extraction, "project:app")["evidence"][0]["source"], "app/pyproject.toml");
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn several_lockfiles_need_the_manager_named_unless_the_manifest_configures_one() {
    let uv = fs::read_to_string(fixture("uv-workspace").join("uv.lock")).unwrap();
    let poetry = fs::read_to_string(fixture("poetry").join("poetry.lock")).unwrap();
    let manifest = "[project]\nname = \"app\"\ndependencies = [\"click\"]\n";
    let root = scratch(
        "several",
        &[("pyproject.toml", manifest), ("uv.lock", &uv), ("poetry.lock", &poetry)],
    );
    let error = format!("{:#}", extract(&root, json!({})).unwrap_err());
    assert!(error.contains("Several lockfiles (uv.lock, poetry.lock)"), "{error}");
    let chosen = extract(&root, json!({"manager": "poetry"})).unwrap();
    assert_eq!(chosen["metadata"]["lockfile"], "poetry.lock");
    fs::write(root.join("pyproject.toml"), format!("{manifest}[tool.uv]\npackage = false\n")).unwrap();
    assert_eq!(extract(&root, json!({})).unwrap()["metadata"]["manager"], "uv");
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn a_dependency_no_lockfile_entry_resolves_is_unresolved() {
    let root = scratch(
        "stale",
        &[
            (
                "pyproject.toml",
                "[tool.poetry]\nname = \"app\"\n[tool.poetry.dependencies]\npython = \"^3.10\"\nclick = \"^8\"\nmissing = \"^1\"\n",
            ),
            (
                "poetry.lock",
                "[[package]]\nname = \"click\"\nversion = \"8.1.7\"\n\n[metadata]\nlock-version = \"2.1\"\n",
            ),
        ],
    );
    let extraction = extract(&root, json!({})).unwrap();
    assert_eq!(extraction["metadata"]["unresolved"], json!([["app", "dependencies", "missing"]]));
    assert_eq!(entity(&extraction, "package:missing")["data"], json!({}));
    assert_eq!(
        edge(&extraction, "project:app", "dependencies", "package:click")["data"]["resolved"],
        "8.1.7"
    );
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn several_locked_versions_of_one_name_keep_the_most_used_copy_under_the_plain_id() {
    let lock = r#"version = 1
requires-python = ">=3.9"

[[package]]
name = "app"
version = "1.0.0"
source = { virtual = "." }
dependencies = [
    { name = "numpy", version = "1.26.4", source = { registry = "https://pypi.org/simple" }, marker = "python_full_version < '3.10'" },
    { name = "numpy", version = "2.1.0", source = { registry = "https://pypi.org/simple" }, marker = "python_full_version >= '3.10'" },
    { name = "tool" },
]

[[package]]
name = "numpy"
version = "1.26.4"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "numpy"
version = "2.1.0"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "tool"
version = "0.1.0"
source = { registry = "https://pypi.org/simple" }
dependencies = [{ name = "numpy", version = "2.1.0", source = { registry = "https://pypi.org/simple" } }]
"#;
    let root = scratch(
        "forked",
        &[
            ("pyproject.toml", "[project]\nname = \"app\"\nversion = \"1.0.0\"\n"),
            ("uv.lock", lock),
        ],
    );
    let extraction = extract(&root, json!({})).unwrap();
    assert_eq!(entity(&extraction, "package:numpy")["data"]["version"], "2.1.0");
    assert_eq!(entity(&extraction, "package:numpy@1")["data"]["version"], "1.26.4");
    let ids: Vec<&str> = extraction["relationships"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["from"] == "project:app" && e["kind"] == "dependencies")
        .map(|e| e["id"].as_str().unwrap())
        .collect();
    assert_eq!(
        ids,
        [
            r#"dependency:["app","dependencies","numpy","package:numpy@1"]"#,
            r#"dependency:["app","dependencies","numpy"]"#,
            r#"dependency:["app","dependencies","tool"]"#,
        ]
    );
    let _ = fs::remove_dir_all(&root);
}
