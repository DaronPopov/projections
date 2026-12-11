//! How an extractor reads the revision: Git objects, a checkout in place, and a scope.

use projections_extractor_sdk::Context;
use serde_json::{Value, json};
use std::fs;
use std::path::Path;
use std::process::Command;

fn git(root: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .args(["-c", "user.name=t", "-c", "user.email=t@example.com"])
        .args(args)
        .current_dir(root)
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
    String::from_utf8(output.stdout).unwrap().trim().to_owned()
}

/// A repository with a committed file, a nested one, an ignored one and a
/// `.gitignore`, and its tree.
fn repository() -> (tempfile::TempDir, String) {
    let root = tempfile::tempdir().unwrap();
    git(root.path(), &["init", "-q"]);
    fs::write(root.path().join("a.txt"), "alpha").unwrap();
    fs::create_dir(root.path().join("src")).unwrap();
    fs::write(root.path().join("src/b.json"), r#"{"b": 1}"#).unwrap();
    fs::write(root.path().join(".gitignore"), "*.log\n").unwrap();
    git(root.path(), &["add", "-A"]);
    git(root.path(), &["commit", "-qm", "one"]);
    fs::write(root.path().join("ignored.log"), "secret").unwrap();
    let tree = git(root.path(), &["rev-parse", "HEAD^{tree}"]);
    (root, tree)
}

fn request(repository: Value) -> Value {
    let mut repository = repository;
    repository["revision"] = json!({"kind": "commit", "ref": "0".repeat(40), "commit": "0".repeat(40), "dirty": false});
    json!({"protocolVersion": 0, "projection": {"id": "t", "definition": {"id": "t", "extractor": "t", "renderer": "graph"}},
        "repository": repository, "capabilities": {"trusted": false, "network": false}})
}

fn objects(root: &Path, tree: &str, scope: Option<Value>) -> Context {
    let mut repository = json!({"mode": "git-objects", "git": {"directory": root.join(".git"), "tree": tree}});
    if let Some(scope) = scope {
        repository["scope"] = scope;
    }
    Context::new("t", request(repository)).unwrap()
}

#[test]
fn git_objects_list_and_read_the_tree_with_nothing_on_disk() {
    let (root, tree) = repository();
    // Changing the working tree changes nothing: the tree is read from objects.
    fs::write(root.path().join("a.txt"), "changed").unwrap();
    let cx = objects(root.path(), &tree, None);
    assert_eq!(cx.mode(), "git-objects");
    assert!(cx.directory().is_none());
    assert_eq!(cx.files().unwrap(), [".gitignore", "a.txt", "src/b.json"]);
    assert_eq!(cx.read_source("a.txt").unwrap(), "alpha");
    assert_eq!(cx.read_json("src/b.json").unwrap()["b"], 1);
    assert_eq!(cx.entry("a.txt").unwrap().size, 5);
    assert!(cx.is_dir("src").unwrap());
    assert!(!cx.is_dir("a.txt").unwrap());
    // Reads interleave on one Git process.
    assert_eq!(cx.read_source("a.txt").unwrap(), "alpha");
    let missing = cx.read_source("ignored.log").unwrap_err().to_string();
    assert!(missing.contains("ignored.log"), "{missing}");
    assert!(cx.read_bytes("a.txt", 2).is_err());
    assert_eq!(cx.read_source("a.txt").unwrap(), "alpha");
}

/// Whether the clone at `root` lacks `object`, asked without fetching it.
fn lacks(root: &Path, object: &str) -> bool {
    git(root, &["rev-list", "--objects", "--missing=print", "--all"])
        .lines()
        .any(|line| line == format!("?{object}"))
}

#[test]
fn git_objects_in_a_partial_clone_fetch_nothing_outside_the_scope() {
    let (origin, first) = repository();
    fs::write(origin.path().join("a.txt"), "beta").unwrap();
    fs::write(origin.path().join("src/b.json"), r#"{"b": 2}"#).unwrap();
    git(origin.path(), &["commit", "-qam", "two"]);
    git(origin.path(), &["config", "uploadpack.allowFilter", "true"]);
    git(origin.path(), &["config", "uploadpack.allowAnySHA1InWant", "true"]);
    let parent = tempfile::tempdir().unwrap();
    git(
        parent.path(),
        &[
            "clone",
            "-q",
            "--no-local",
            "--filter=blob:none",
            origin.path().to_str().unwrap(),
            "clone",
        ],
    );
    let root = parent.path().join("clone");
    let outside = git(&root, &["rev-parse", &format!("{first}:a.txt")]);
    assert!(lacks(&root, &outside));
    // Listing the tree and sizing a file in the scope reads nothing else, so nothing else is fetched.
    let cx = objects(&root, &first, Some(json!(["src"])));
    assert_eq!(cx.files().unwrap(), ["src/b.json"]);
    assert_eq!(cx.entry("src/b.json").unwrap().size, 8);
    assert_eq!(cx.read_json("src/b.json").unwrap()["b"], 1);
    assert!(lacks(&root, &outside));
}

#[test]
#[should_panic(expected = "reads the revision from Git objects")]
fn git_objects_have_no_root() {
    let (root, tree) = repository();
    objects(root.path(), &tree, None).root();
}

#[test]
fn a_scope_narrows_the_files_and_refuses_reads_outside_it() {
    let (root, tree) = repository();
    let cx = objects(root.path(), &tree, Some(json!(["src"])));
    assert_eq!(cx.files().unwrap(), ["src/b.json"]);
    assert_eq!(cx.scope().unwrap(), ["src"]);
    let outside = cx.read_source("a.txt").unwrap_err().to_string();
    assert!(
        outside.contains("a.txt") && outside.contains("outside its declared scope"),
        "{outside}"
    );
    let escaping = json!({"mode": "git-objects", "git": {"directory": root.path().join(".git"), "tree": tree}, "scope": ["../x"]});
    assert!(Context::new("t", request(escaping)).is_err());
}

#[test]
fn a_nested_project_is_the_root_extractors_see() {
    let (root, tree) = repository();
    let repository = json!({"mode": "git-objects", "git": {"directory": root.path().join(".git"), "tree": tree},
        "project": "src", "scope": ["a.txt", "src"]});
    let cx = Context::new("t", request(repository)).unwrap();
    assert_eq!(cx.project(), "src");
    assert_eq!(cx.files().unwrap(), ["b.json"]);
    assert_eq!(cx.repository_files().unwrap(), ["a.txt", "src/b.json"]);
    assert_eq!(cx.read_json("b.json").unwrap()["b"], 1);
    // A scope that includes it lets the project read outside itself, but never outside the repository.
    assert_eq!(cx.read_source("../a.txt").unwrap(), "alpha");
    assert!(cx.exists(".").unwrap() && cx.exists("../a.txt").unwrap());
    assert!(
        cx.read_source("../../a.txt")
            .unwrap_err()
            .to_string()
            .contains("stay within the repository")
    );
    let outside = cx.read_source("../.gitignore").unwrap_err().to_string();
    assert!(outside.contains("outside its declared scope"), "{outside}");
    let on_disk = Context::new("t", request(json!({"mode": "in-place", "root": root.path(), "project": "src"}))).unwrap();
    assert_eq!(
        on_disk.root(),
        projections_extractor_sdk::canonical(&root.path().join("src")).unwrap()
    );
    assert_eq!(
        on_disk.repository_root().unwrap(),
        projections_extractor_sdk::canonical(root.path()).unwrap()
    );
    for project in ["../x", "src/", "/src", "./src"] {
        let request = request(json!({"mode": "in-place", "root": root.path(), "project": project}));
        assert!(Context::new("t", request).is_err(), "{project}");
    }
}

#[test]
fn a_checkout_in_place_is_what_git_lists_and_ignored_files_are_refused() {
    let (root, _) = repository();
    fs::write(root.path().join("untracked.txt"), "new").unwrap();
    fs::remove_file(root.path().join("src/b.json")).unwrap();
    let cx = Context::new("t", request(json!({"mode": "in-place", "root": root.path()}))).unwrap();
    assert_eq!(cx.files().unwrap(), [".gitignore", "a.txt", "untracked.txt"]);
    assert_eq!(cx.read_source("untracked.txt").unwrap(), "new");
    let ignored = cx.read_source("ignored.log").unwrap_err().to_string();
    assert!(ignored.contains("Git ignores it"), "{ignored}");
}

#[test]
fn build_outputs_join_a_checkout_even_when_git_ignores_them() {
    let (root, tree) = repository();
    let cx = Context::new(
        "t",
        request(json!({"mode": "in-place", "root": root.path(), "buildOutputs": ["ignored.log"]})),
    )
    .unwrap();
    assert_eq!(cx.files().unwrap(), [".gitignore", "a.txt", "ignored.log", "src/b.json"]);
    assert_eq!(cx.read_source("ignored.log").unwrap(), "secret");
    assert!(cx.input_exists("ignored.log").unwrap());
    // Git objects hold nothing on disk to name.
    let objects = json!({"mode": "git-objects", "git": {"directory": root.path().join(".git"), "tree": tree},
        "buildOutputs": ["ignored.log"]});
    assert!(Context::new("t", request(objects)).is_err());
}

#[test]
fn a_materialization_is_every_file_under_its_root() {
    let (root, _) = repository();
    let cx = Context::new("t", request(json!({"mode": "materialized", "root": root.path().join("src")}))).unwrap();
    assert_eq!(cx.files().unwrap(), ["b.json"]);
    assert_eq!(cx.read_json("b.json").unwrap()["b"], 1);
}

#[test]
fn the_runners_list_taken_before_prepare_is_the_revisions_files_in_every_mode() {
    let (root, _) = repository();
    // Prepare steps installed dependencies and generated a file Git doesn't ignore.
    fs::create_dir_all(root.path().join("node_modules/x")).unwrap();
    fs::write(root.path().join("node_modules/x/index.js"), "installed").unwrap();
    fs::write(root.path().join("generated.txt"), "generated").unwrap();
    let listing = tempfile::NamedTempFile::new().unwrap();
    fs::write(listing.path(), r#"[".gitignore", "src/b.json", "a.txt"]"#).unwrap();
    for mode in ["in-place", "workspace", "materialized"] {
        let cx = Context::new(
            "t",
            request(json!({"mode": mode, "root": root.path(), "files": {"file": listing.path()}})),
        )
        .unwrap();
        assert_eq!(cx.files().unwrap(), [".gitignore", "a.txt", "src/b.json"], "{mode}");
        // Prepare output stays on disk, to read by path.
        assert_eq!(fs::read_to_string(cx.root().join("node_modules/x/index.js")).unwrap(), "installed");
    }
    // Generated files join it only as declared build outputs.
    let cx = Context::new(
        "t",
        request(json!({"mode": "workspace", "root": root.path(), "files": {"file": listing.path()}, "buildOutputs": ["generated.txt"]})),
    )
    .unwrap();
    assert_eq!(cx.files().unwrap(), [".gitignore", "a.txt", "generated.txt", "src/b.json"]);
    assert_eq!(cx.read_source("generated.txt").unwrap(), "generated");
    fs::write(listing.path(), r#"["../outside"]"#).unwrap();
    let cx = Context::new(
        "t",
        request(json!({"mode": "in-place", "root": root.path(), "files": {"file": listing.path()}})),
    )
    .unwrap();
    assert!(cx.files().is_err());
}

#[test]
fn a_declared_input_the_revision_lacks_is_recorded_as_missing_however_it_is_read() {
    let (root, tree) = repository();
    let from_objects = objects(root.path(), &tree, None);
    let in_place = Context::new("t", request(json!({"mode": "in-place", "root": root.path()}))).unwrap();
    let materialized = Context::new("t", request(json!({"mode": "materialized", "root": root.path()}))).unwrap();
    for cx in [&from_objects, &in_place, &materialized] {
        assert!(cx.exists("a.txt").unwrap());
        assert!(cx.exists("./src/").unwrap());
        assert!(cx.input_exists("src/b.json").unwrap());
        assert!(!cx.input_exists("packages/api/schema.prisma").unwrap());
        assert!(!cx.input_exists("./deploy/").unwrap());
        cx.missing_input("deploy/*.yaml");
        assert_eq!(cx.missing_inputs(), ["deploy", "deploy/*.yaml", "packages/api/schema.prisma"]);
        let finished = cx.finish(json!({"entities": []})).unwrap();
        assert_eq!(
            finished["missingInputs"],
            json!(["deploy", "deploy/*.yaml", "packages/api/schema.prisma"])
        );
        assert!(cx.exists("../outside").is_err());
    }
    // Outside a declared scope is an error, not absence.
    let scoped = objects(root.path(), &tree, Some(json!(["src"])));
    assert!(!scoped.input_exists("src/missing.json").unwrap());
    assert!(
        scoped
            .input_exists("a.txt")
            .unwrap_err()
            .to_string()
            .contains("outside its declared scope")
    );
    // Git ignores it, so it isn't part of the checkout's revision.
    assert!(!in_place.exists("ignored.log").unwrap());
    // Nothing missing adds nothing.
    let clean = Context::new("t", request(json!({"mode": "in-place", "root": root.path()}))).unwrap();
    assert_eq!(clean.finish(json!({"entities": []})).unwrap(), json!({"entities": []}));
}

fn checkout(root: &Path) -> Context {
    Context::new("t", request(json!({"mode": "in-place", "root": root}))).unwrap()
}

fn empty() -> Value {
    json!({"protocolVersion": 0, "schema": "graph/v0", "entities": [], "relationships": []})
}

#[test]
fn a_subject_none_of_whose_anchors_exists_is_absent() {
    let (root, _) = repository();
    let cx = checkout(root.path());
    assert!(!cx.subject_exists(".github/workflows/ci.yml").unwrap());
    assert!(!cx.subject_matches("deploy/*.yaml", cx.files().unwrap()).unwrap());
    let absent = cx.finish(empty()).unwrap();
    assert_eq!(absent["presence"], "absent");
    assert_eq!(absent["missingInputs"], json!([".github/workflows/ci.yml", "deploy/*.yaml"]));
    assert!(projections_engine::normalize(&absent, "").is_ok());
    // Returning items anyway is the extractor's error, naming what it didn't find.
    let mut items = empty();
    items["entities"] = json!([{"id": "a", "kind": "entity", "label": "a"}]);
    let error = cx.finish(items).unwrap_err().to_string();
    assert_eq!(
        error,
        "t found none of its subject (.github/workflows/ci.yml, deploy/*.yaml) but returned items; return none when its subject is absent"
    );
}

#[test]
fn alternative_discovery_globs_anchor_those_the_revision_uses_or_every_one_when_it_uses_none() {
    let (root, _) = repository();
    let cx = checkout(root.path());
    let files = cx.files().unwrap().to_vec();
    assert!(cx.subject_matches_any(&["./src/*.json", "**/*.yaml"], &files).unwrap());
    let present = cx.finish(empty()).unwrap();
    assert_eq!(present["presence"], "present");
    assert!(present.get("missingInputs").is_none());
    let cx = checkout(root.path());
    assert!(!cx.subject_matches_any(&["**/*.prisma", "**/*.yaml"], &files).unwrap());
    let absent = cx.finish(empty()).unwrap();
    assert_eq!(absent["presence"], "absent");
    assert_eq!(absent["missingInputs"], json!(["**/*.prisma", "**/*.yaml"]));
}

#[test]
fn a_subject_some_of_whose_anchors_exist_is_present_and_names_the_rest() {
    let (root, _) = repository();
    let cx = checkout(root.path());
    assert!(cx.subject_exists("a.txt").unwrap());
    assert!(!cx.subject_exists("./b.txt").unwrap());
    assert!(cx.subject_matches("src/*.json", cx.files().unwrap()).unwrap());
    // Written from the project, as the Node and Python helpers accept it.
    assert!(cx.subject_matches("./src/*.json", cx.files().unwrap()).unwrap());
    assert!(cx.subject_matches("./", cx.files().unwrap()).is_err());
    // An auxiliary input's absence is recorded but leaves the subject as it is.
    assert!(!cx.input_exists("values.yaml").unwrap());
    let mut items = empty();
    items["entities"] = json!([{"id": "a", "kind": "entity", "label": "a"}]);
    let present = cx.finish(items).unwrap();
    assert_eq!(present["presence"], "present");
    assert_eq!(present["missingInputs"], json!(["b.txt", "values.yaml"]));
    // Present and empty is present too.
    assert_eq!(cx.finish(empty()).unwrap()["presence"], "present");
}

#[test]
fn presence_is_left_unreported_without_anchors_and_as_written_when_the_extractor_reports_it() {
    let (root, _) = repository();
    let cx = checkout(root.path());
    assert!(!cx.input_exists("values.yaml").unwrap());
    let unreported = cx.finish(empty()).unwrap();
    assert!(unreported.get("presence").is_none());
    assert_eq!(unreported["missingInputs"], json!(["values.yaml"]));
    assert!(!cx.subject_exists("ci.yml").unwrap());
    let mut reported = empty();
    reported["presence"] = json!("present");
    assert_eq!(cx.finish(reported).unwrap()["presence"], "present");
}
