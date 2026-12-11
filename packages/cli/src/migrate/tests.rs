use super::*;
use std::fs;

fn write(root: &Path, path: &str, text: &str) {
    let path = root.join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn read(root: &Path, path: &str) -> String {
    fs::read_to_string(root.join(path)).unwrap()
}

/// A flat projection `map` with rules, rule tests, a comparator beside it and its tests with a fixture.
fn flat(root: &Path) {
    write(
        root,
        ".github/projections/map.json",
        r#"{
  "$schema": "../s/definition.json",
  "id": "map",
  "extractor": {"command": ["node", ".github/projections/map/extract.mjs"], "sources": [".github/projections/map/extract.mjs", ".github/projections/map.comparator.yaml"]},
  "comparator": {"file": ".github/projections/map.comparator.yaml", "options": {"kinds": ["service"]}},
  "renderer": "graph"
}
"#,
    );
    write(root, ".github/projections/map/extract.mjs", "// extractor\n");
    write(
        root,
        ".github/projections/map.rules.yaml",
        "# yaml-language-server: $schema=../s/rules.json\nformat: projections.rules\n",
    );
    write(root, ".github/projections/map.rules.test.yaml", "format: projections.rule-tests\n");
    write(
        root,
        ".github/projections/map.comparator.yaml",
        "# yaml-language-server: $schema=https://example.com/comparator.json\nformat: projections.comparator\n",
    );
    write(
        root,
        ".github/projections/map.comparator.test.yaml",
        "format: projections.comparator-tests\nversion: 0\ncases:\n  - name: one\n    before: {file: map/fixtures/before.json}\n    after:\n      file: 'map/fixtures/after.json'\n    snapshot: map/snapshot.json\n    expect: {count: 1}\n",
    );
    write(root, ".github/projections/environment.json", "{}\n");
}

#[test]
fn a_dry_run_plans_every_move_and_changes_nothing() {
    let root = tempfile::tempdir().unwrap();
    flat(root.path());
    let plan = plan(root.path()).unwrap();
    let moves: Vec<(&str, &str)> = plan.projections[0]
        .moves
        .iter()
        .map(|moving| (moving.from.as_str(), moving.to.as_str()))
        .collect();
    assert_eq!(
        moves,
        [
            (".github/projections/map.json", ".github/projections/map/projection.json"),
            (".github/projections/map.rules.yaml", ".github/projections/map/rules.yaml"),
            (".github/projections/map.rules.test.yaml", ".github/projections/map/rules.test.yaml"),
            (".github/projections/map.comparator.yaml", ".github/projections/map/comparator.yaml"),
            (
                ".github/projections/map.comparator.test.yaml",
                ".github/projections/map/comparator.test.yaml"
            ),
        ]
    );
    assert!(
        plan.text(false)
            .contains("Would move .github/projections/map.json -> .github/projections/map/projection.json")
    );
    assert_eq!(plan.json(false)["written"], false);
    assert!(root.path().join(".github/projections/map.json").exists());
    assert!(!root.path().join(".github/projections/map/projection.json").exists());
}

#[test]
fn migrating_moves_the_files_and_rewrites_their_paths_once() {
    let root = tempfile::tempdir().unwrap();
    flat(root.path());
    let planned = plan(root.path()).unwrap();
    apply(root.path(), &planned, None).unwrap();

    let definition: Value = serde_json::from_str(&read(root.path(), ".github/projections/map/projection.json")).unwrap();
    assert_eq!(definition["$schema"], "../../s/definition.json");
    assert_eq!(definition["comparator"]["file"], ".github/projections/map/comparator.yaml");
    assert_eq!(definition["extractor"]["sources"][1], ".github/projections/map/comparator.yaml");
    // The projection's own code was already in its folder.
    assert_eq!(definition["extractor"]["command"][1], ".github/projections/map/extract.mjs");
    assert!(read(root.path(), ".github/projections/map/rules.yaml").starts_with("# yaml-language-server: $schema=../../s/rules.json\n"));
    // A URL is not a relative path.
    assert!(read(root.path(), ".github/projections/map/comparator.yaml").contains("$schema=https://example.com/comparator.json"));
    let tests = read(root.path(), ".github/projections/map/comparator.test.yaml");
    assert!(tests.contains("before: {file: fixtures/before.json}"), "{tests}");
    assert!(tests.contains("file: 'fixtures/after.json'"), "{tests}");
    assert!(tests.contains("snapshot: snapshot.json"), "{tests}");
    for old in [
        "map.json",
        "map.rules.yaml",
        "map.rules.test.yaml",
        "map.comparator.yaml",
        "map.comparator.test.yaml",
    ] {
        assert!(!root.path().join(".github/projections").join(old).exists(), "{old}");
    }
    assert!(root.path().join(".github/projections/environment.json").exists());

    // Again: nothing is left to move.
    let again = plan(root.path()).unwrap();
    assert!(again.projections.is_empty());
    assert!(again.text(false).starts_with("Nothing to migrate"));
}

#[test]
fn a_comparator_in_the_projections_folder_is_renamed_in_place() {
    let root = tempfile::tempdir().unwrap();
    write(
        root.path(),
        ".github/projections/topology.json",
        r#"{"id": "topology", "extractor": "repository-map", "renderer": "graph", "comparator": ".github/projections/topology/topology.comparator.yaml"}"#,
    );
    write(
        root.path(),
        ".github/projections/topology/topology.comparator.yaml",
        "# yaml-language-server: $schema=../../s/comparator.json\nformat: projections.comparator\n",
    );
    write(
        root.path(),
        ".github/projections/topology/topology.comparator.test.yaml",
        "format: projections.comparator-tests\nversion: 0\ncases:\n  - name: one\n    before: {file: fixtures/a.json}\n    after: {file: fixtures/a.json}\n",
    );
    let planned = plan(root.path()).unwrap();
    apply(root.path(), &planned, None).unwrap();
    let definition: Value = serde_json::from_str(&read(root.path(), ".github/projections/topology/projection.json")).unwrap();
    assert_eq!(definition["comparator"], ".github/projections/topology/comparator.yaml");
    // The same folder: relative paths stay as they are.
    assert!(read(root.path(), ".github/projections/topology/comparator.yaml").contains("$schema=../../s/comparator.json"));
    assert!(read(root.path(), ".github/projections/topology/comparator.test.yaml").contains("{file: fixtures/a.json}"));
}

#[test]
fn nothing_moves_when_a_projection_is_in_both_layouts() {
    let root = tempfile::tempdir().unwrap();
    write(
        root.path(),
        ".github/projections/a.json",
        r#"{"id": "a", "extractor": "repository-map", "renderer": "graph"}"#,
    );
    write(
        root.path(),
        ".github/projections/b.json",
        r#"{"id": "b", "extractor": "repository-map", "renderer": "graph"}"#,
    );
    write(
        root.path(),
        ".github/projections/b/projection.json",
        r#"{"id": "b", "extractor": "repository-map", "renderer": "graph"}"#,
    );
    let error = plan(root.path()).unwrap_err().to_string();
    assert!(error.contains("Projection b is defined in both layouts"), "{error}");
    assert!(root.path().join(".github/projections/a.json").exists());
}

#[test]
fn a_flat_file_without_an_id_is_reported_not_guessed() {
    let root = tempfile::tempdir().unwrap();
    write(root.path(), ".github/projections/broken.json", "{");
    let error = plan(root.path()).unwrap_err().to_string();
    assert!(
        error.contains(".github/projections/broken.json has no valid projection ID"),
        "{error}"
    );
}

#[test]
fn paths_are_rewritten_relative_to_where_files_go() {
    assert_eq!(relative("d/map", "s/x.json"), "../../s/x.json");
    assert_eq!(relative("a/b", "a/b/c.json"), "c.json");
    assert_eq!(moved_relative("x/y.json", "d", "d/map").as_deref(), Some("../x/y.json"));
    assert_eq!(moved_relative("../y.json", "d/map", "d/map"), None);
    assert_eq!(moved_relative("https://example.com/s.json", "d", "d/map"), None);
}

#[test]
fn a_flat_projection_already_in_a_folder_in_the_other_directory_is_refused() {
    let root = tempfile::tempdir().unwrap();
    write(
        root.path(),
        ".github/projections/map.json",
        r#"{"id": "map", "extractor": "repository-map", "renderer": "graph"}"#,
    );
    write(
        root.path(),
        ".projections/map/projection.json",
        r#"{"id": "map", "extractor": "repository-map", "renderer": "graph"}"#,
    );
    let error = plan(root.path()).unwrap_err().to_string();
    assert!(
        error.contains("Projection map is defined in both layouts, .projections/map/projection.json"),
        "{error}"
    );
}

#[test]
fn a_folder_definition_naming_a_moved_file_is_rewritten() {
    let root = tempfile::tempdir().unwrap();
    write(
        root.path(),
        ".github/projections/a.json",
        r#"{"id": "a", "extractor": "repository-map", "renderer": "graph", "comparator": ".github/projections/a.comparator.yaml"}"#,
    );
    write(
        root.path(),
        ".github/projections/a.comparator.yaml",
        "format: projections.comparator\n",
    );
    write(
        root.path(),
        ".github/projections/b/projection.json",
        r#"{"id": "b", "extractor": "repository-map", "renderer": "graph", "comparator": ".github/projections/a.comparator.yaml"}"#,
    );
    let planned = plan(root.path()).unwrap();
    assert_eq!(planned.updated, [".github/projections/b/projection.json"]);
    apply(root.path(), &planned, None).unwrap();
    let b: Value = serde_json::from_str(&read(root.path(), ".github/projections/b/projection.json")).unwrap();
    assert_eq!(b["comparator"], ".github/projections/a/comparator.yaml");
}

#[test]
fn shorthand_fixture_paths_are_rewritten_and_ones_it_cant_rewrite_stop_the_migration() {
    let root = tempfile::tempdir().unwrap();
    let definition =
        r#"{"id": "map", "extractor": "repository-map", "renderer": "graph", "comparator": ".github/projections/map.comparator.yaml"}"#;
    write(root.path(), ".github/projections/map.json", definition);
    write(
        root.path(),
        ".github/projections/map.comparator.yaml",
        "format: projections.comparator\n",
    );
    write(
        root.path(),
        ".github/projections/map.comparator.test.yaml",
        "format: projections.comparator-tests\nversion: 0\ncases:\n  - name: one\n    before: map/fixtures/a.json\n    after: \"map/fixtures/b.json\"\n",
    );
    apply(root.path(), &plan(root.path()).unwrap(), None).unwrap();
    let tests = read(root.path(), ".github/projections/map/comparator.test.yaml");
    assert!(tests.contains("before: fixtures/a.json\n"), "{tests}");
    assert!(tests.contains("after: \"fixtures/b.json\"\n"), "{tests}");

    let root = tempfile::tempdir().unwrap();
    write(root.path(), ".github/projections/map.json", definition);
    write(
        root.path(),
        ".github/projections/map.comparator.yaml",
        "format: projections.comparator\n",
    );
    write(
        root.path(),
        ".github/projections/map.comparator.test.yaml",
        "format: projections.comparator-tests\nversion: 0\ncases:\n  - name: one\n    before:\n      file: >-\n        map/fixtures/a.json\n    after: \"map/fixtures/\\u0062.json\"\n",
    );
    let error = plan(root.path()).unwrap_err().to_string();
    assert!(
        error.contains("/cases/0/before/file (map/fixtures/a.json) is written in a way migrate can't rewrite"),
        "{error}"
    );
    assert!(root.path().join(".github/projections/map.json").exists());
}

#[cfg(unix)]
#[test]
fn a_symlinked_or_occupied_folder_stops_the_migration_before_anything_moves() {
    let root = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    write(
        root.path(),
        ".github/projections/a.json",
        r#"{"id": "a", "extractor": "repository-map", "renderer": "graph"}"#,
    );
    write(
        root.path(),
        ".github/projections/map.json",
        r#"{"id": "map", "extractor": "repository-map", "renderer": "graph"}"#,
    );
    std::os::unix::fs::symlink(outside.path(), root.path().join(".github/projections/map")).unwrap();
    let error = plan(root.path()).unwrap_err().to_string();
    assert!(error.contains(".github/projections/map is a symlink"), "{error}");

    fs::remove_file(root.path().join(".github/projections/map")).unwrap();
    write(root.path(), ".github/projections/map", "a file\n");
    let error = plan(root.path()).unwrap_err().to_string();
    assert!(error.contains(".github/projections/map is not a folder"), "{error}");
    assert!(root.path().join(".github/projections/a.json").exists());
    assert_eq!(fs::read_dir(outside.path()).unwrap().count(), 0);
}
