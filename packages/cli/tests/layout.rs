//! The projection folder layout (`.github/projections/<id>/projection.json`),
//! the deprecated flat layout it replaces, and `projections migrate`.

use serde_json::Value;
use std::{
    fs,
    path::Path,
    process::{Command, Output},
};

fn git(root: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .args(["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"])
        .args(args)
        .current_dir(root)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "git {args:?}: {}{}",
        String::from_utf8_lossy(&output.stderr),
        String::from_utf8_lossy(&output.stdout)
    );
    String::from_utf8(output.stdout).unwrap()
}

fn repository() -> tempfile::TempDir {
    let root = tempfile::tempdir().unwrap();
    git(root.path(), &["init", "--template=", "--quiet"]);
    git(root.path(), &["config", "user.name", "Layout fixture"]);
    git(root.path(), &["config", "user.email", "layout@example.invalid"]);
    fs::create_dir_all(root.path().join("src")).unwrap();
    fs::write(root.path().join("src/index.ts"), "export {}\n").unwrap();
    root
}

fn write(root: &Path, path: &str, text: &str) {
    let path = root.join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn definition(id: &str) -> String {
    format!(r#"{{"id": "{id}", "extractor": "repository-map", "renderer": "file-packing"}}"#)
}

fn cli(cwd: &Path, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_projections"))
        .args(args)
        .current_dir(cwd)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .output()
        .unwrap()
}

/// Standard output and standard error of a command that must succeed.
fn succeed(output: Output) -> (String, String) {
    assert!(
        output.status.success(),
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    (String::from_utf8(output.stdout).unwrap(), String::from_utf8(output.stderr).unwrap())
}

/// `list --json`'s document and standard error; it fails when a definition file is invalid.
fn listed(root: &Path) -> (Value, String) {
    let output = cli(root, &["list", "--json"]);
    let document: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(output.status.success(), document["invalid"] == serde_json::json!([]), "{document}");
    (document, String::from_utf8(output.stderr).unwrap())
}

fn ids(list: &Value) -> Vec<&str> {
    list["projections"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["id"].as_str().unwrap())
        .collect()
}

#[test]
fn both_layouts_are_discovered_and_only_the_flat_one_is_warned_of() {
    let repo = repository();
    let root = repo.path();
    write(root, ".github/projections/folder/projection.json", &definition("folder"));
    write(root, ".github/projections/flat.json", &definition("flat"));
    write(
        root,
        ".github/projections/environment.json",
        r#"{"format": "projections.environment", "version": 0}"#,
    );
    git(root, &["add", "-A"]);
    git(root, &["commit", "--quiet", "-m", "Start"]);
    let (list, stderr) = listed(root);
    assert_eq!(ids(&list), ["flat", "folder"]);
    assert_eq!(list["invalid"], serde_json::json!([]));
    assert!(
        stderr.contains(
            "warning: .github/projections/flat.json uses the flat projection layout, which is deprecated and will stop being read in a future release: run `projections migrate` to move it to .github/projections/flat/projection.json"
        ),
        "{stderr}"
    );
    assert_eq!(stderr.matches("flat projection layout").count(), 1, "{stderr}");
    assert!(!stderr.contains("folder"), "{stderr}");
}

#[test]
fn several_flat_definitions_are_warned_of_once_whichever_projection_a_command_names() {
    let repo = repository();
    let root = repo.path();
    for id in ["one", "two", "three"] {
        write(root, &format!(".github/projections/{id}.json"), &definition(id));
    }
    git(root, &["add", "-A"]);
    git(root, &["commit", "--quiet", "-m", "Start"]);
    let (_, stderr) = listed(root);
    assert_eq!(stderr.matches("flat projection layout").count(), 1, "{stderr}");
    assert!(
        stderr.contains(
            "warning: .github/projections/one.json and 2 other files each uses the flat projection layout, which is deprecated and will stop being read in a future release: run `projections migrate`"
        ),
        "{stderr}"
    );
    let output = cli(root, &["check", "-p", "two"]);
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert_eq!(stderr.matches("flat projection layout").count(), 1, "{stderr}");
}

#[test]
fn a_projection_in_both_layouts_is_an_error_not_a_choice() {
    let repo = repository();
    let root = repo.path();
    write(root, ".github/projections/map/projection.json", &definition("map"));
    write(root, ".github/projections/map.json", &definition("map"));
    write(root, ".github/projections/other/projection.json", &definition("other"));
    git(root, &["add", "-A"]);
    git(root, &["commit", "--quiet", "-m", "Start"]);
    let (list, _) = listed(root);
    assert_eq!(ids(&list), ["other"]);
    let invalid = &list["invalid"][0];
    assert_eq!(invalid["id"], "map");
    assert_eq!(invalid["path"], ".github/projections/map.json");
    let message = invalid["diagnostics"][0]["message"].as_str().unwrap();
    assert!(
        message.starts_with(
            "Projection map is defined in both layouts: .github/projections/map/projection.json and the deprecated flat .github/projections/map.json"
        ),
        "{message}"
    );
    let output = cli(root, &["show", "-p", "map", "--json"]);
    assert!(!output.status.success());
}

#[test]
fn a_folder_names_its_projection() {
    let repo = repository();
    let root = repo.path();
    write(root, ".github/projections/map/projection.json", &definition("plan"));
    git(root, &["add", "-A"]);
    git(root, &["commit", "--quiet", "-m", "Start"]);
    let (list, _) = listed(root);
    assert_eq!(list["invalid"][0]["id"], "map");
    assert!(
        list["invalid"][0]["diagnostics"][0]["message"]
            .as_str()
            .unwrap()
            .contains("a projection's folder is named after its ID"),
        "{list}"
    );
}

#[test]
fn rules_are_found_in_the_folder_and_the_flat_layout() {
    let repo = repository();
    let root = repo.path();
    let rules = "format: projections.rules\nversion: 0\nrules: []\n";
    write(root, ".github/projections/folder/projection.json", &definition("folder"));
    write(root, ".github/projections/folder/rules.yaml", rules);
    write(root, ".github/projections/flat.json", &definition("flat"));
    write(root, ".github/projections/flat.rules.yaml", rules);
    git(root, &["add", "-A"]);
    git(root, &["commit", "--quiet", "-m", "Start"]);
    for (id, path) in [
        ("folder", ".github/projections/folder/rules.yaml"),
        ("flat", ".github/projections/flat.rules.yaml"),
    ] {
        let output = cli(root, &["enforce", "-p", id, "--json"]);
        let stdout = String::from_utf8_lossy(&output.stdout);
        assert!(stdout.contains(path), "{id}: {stdout}{}", String::from_utf8_lossy(&output.stderr));
    }
}

#[test]
fn migrate_moves_flat_projections_with_git_mv_once_and_dry_runs_change_nothing() {
    let repo = repository();
    let root = repo.path();
    write(
        root,
        ".github/projections/map.json",
        r#"{"id": "map", "extractor": "repository-map", "renderer": "file-packing", "comparator": ".github/projections/map.comparator.yaml"}"#,
    );
    write(
        root,
        ".github/projections/map.rules.yaml",
        "format: projections.rules\nversion: 0\nrules: []\n",
    );
    write(
        root,
        ".github/projections/map.comparator.yaml",
        "format: projections.comparator\nversion: 0\n",
    );
    write(root, ".github/projections/kept/projection.json", &definition("kept"));
    git(root, &["add", "-A"]);
    git(root, &["commit", "--quiet", "-m", "Start"]);

    let (dry, _) = succeed(cli(root, &["migrate", "--dry-run"]));
    assert!(
        dry.contains("Would move .github/projections/map.json -> .github/projections/map/projection.json"),
        "{dry}"
    );
    assert!(
        dry.contains("Would move .github/projections/map.rules.yaml -> .github/projections/map/rules.yaml"),
        "{dry}"
    );
    assert!(root.join(".github/projections/map.json").is_file());
    assert_eq!(git(root, &["status", "--porcelain"]), "");

    let (moved, _) = succeed(cli(root, &["migrate", "--json"]));
    let moved: Value = serde_json::from_str(&moved).unwrap();
    assert_eq!(moved["written"], true);
    assert_eq!(moved["projections"][0]["id"], "map");
    // Staged as renames, so history follows.
    let status = git(root, &["status", "--porcelain"]);
    assert!(
        status.contains("R  .github/projections/map.json -> .github/projections/map/projection.json"),
        "{status}"
    );
    assert!(!status.contains("RM "), "{status}");
    assert!(
        status.contains("R  .github/projections/map.rules.yaml -> .github/projections/map/rules.yaml"),
        "{status}"
    );
    let definition: Value =
        serde_json::from_str(&fs::read_to_string(root.join(".github/projections/map/projection.json")).unwrap()).unwrap();
    assert_eq!(definition["comparator"], ".github/projections/map/comparator.yaml");

    let (again, _) = succeed(cli(root, &["migrate"]));
    assert!(again.starts_with("Nothing to migrate"), "{again}");
    let (list, stderr) = listed(root);
    assert_eq!(ids(&list), ["kept", "map"]);
    assert!(!stderr.contains("deprecated"), "{stderr}");
}

#[test]
fn migrate_works_in_a_nested_project() {
    let repo = repository();
    let root = repo.path();
    write(root, ".github/projections/whole.json", &definition("whole"));
    write(root, "packages/app/src/index.ts", "export {}\n");
    write(
        root,
        "packages/app/.github/projections/app.json",
        r#"{"id": "app", "extractor": "repository-map", "renderer": "file-packing", "comparator": {"file": ".github/projections/app.comparator.yaml"}}"#,
    );
    write(
        root,
        "packages/app/.github/projections/app.comparator.yaml",
        "format: projections.comparator\nversion: 0\n",
    );
    git(root, &["add", "-A"]);
    git(root, &["commit", "--quiet", "-m", "Start"]);
    succeed(cli(root, &["-C", "packages/app", "migrate"]));
    let definition: Value =
        serde_json::from_str(&fs::read_to_string(root.join("packages/app/.github/projections/app/projection.json")).unwrap()).unwrap();
    // Still relative to the nested project.
    assert_eq!(definition["comparator"]["file"], ".github/projections/app/comparator.yaml");
    assert!(root.join("packages/app/.github/projections/app/comparator.yaml").is_file());
    // The repository's root project is another project, left as it is.
    assert!(root.join(".github/projections/whole.json").is_file());
}
