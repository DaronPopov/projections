//! The same workspace, locked by npm, pnpm, Yarn classic, Yarn Berry and Bun. Each
//! fixture's lockfile was written by the package manager itself; regenerate the
//! golden extractions with
//! `PROJECTIONS_UPDATE_GOLDEN=1 cargo test -p projections-extractor-workspace-dependencies`.

use projections_extractor_sdk::repository_files;
use projections_extractor_sdk::testing::{self, golden};
use projections_extractor_workspace_dependencies::{collect, unsupported_lockfile};
use serde_json::{Value, json};
use std::collections::BTreeSet;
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
    let files: Vec<String> = repository_files(root)
        .unwrap()
        .into_iter()
        .filter(|f| !f.ends_with(".expected.json"))
        .collect();
    let definition = json!({"id":"dependencies","extractor":"workspace-dependencies","inputs":inputs});
    testing::extract(&testing::context(root, definition).with_files(files), collect)
}

fn manager(name: &str) -> Value {
    let root = fixture(name);
    let extraction = extract(&root, json!({})).unwrap();
    golden(&root.parent().unwrap().join(format!("{name}.expected.json")), &extraction);
    extraction
}

/// `(from, kind, to, alias, declared, resolved)` for every relationship.
fn edges(extraction: &Value) -> BTreeSet<String> {
    extraction["relationships"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| {
            format!(
                "{} {} {} {} {} {}",
                e["from"], e["kind"], e["to"], e["data"]["alias"], e["data"]["version"], e["data"]["resolved"]
            )
        })
        .collect()
}

fn entity<'a>(extraction: &'a Value, id: &str) -> &'a Value {
    extraction["entities"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["id"] == id)
        .unwrap_or_else(|| panic!("missing {id}"))
}

#[test]
fn npm_workspaces_resolve_from_package_lock() {
    let npm = manager("npm");
    assert_eq!(npm["metadata"]["packageManager"], "npm");
    assert_eq!(npm["metadata"]["lockfileVersion"], "3");
    assert_eq!(entity(&npm, "workspace:./packages/api")["label"], "@acme/api");
    assert!(!npm.to_string().contains("@acme/legacy"), "negated glob");
    let alias = npm["relationships"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["data"]["alias"] == "number-check")
        .unwrap();
    // is-number is installed at three majors at once, so each is its own package: 6.0.0 and 7.0.0 have two dependents
    // each, so the lower keeps the name, and the others are named by major.
    assert_eq!(alias["to"], "package:is-number");
    assert_eq!(alias["data"]["resolved"], "6.0.0");
    assert_eq!(alias["id"], r#"dependency:["./packages/api","dependencies","number-check"]"#);
    // A package records its name, which a second installed version's ID encodes.
    assert_eq!(
        entity(&npm, "package:is-number")["data"],
        json!({"name":"is-number","version":"6.0.0"})
    );
    assert_eq!(entity(&npm, "package:is-odd@3")["data"]["name"], "is-odd");
    assert_eq!(entity(&npm, "workspace:./packages/api")["data"]["name"], "@acme/api");
    assert_eq!(entity(&npm, "package:is-odd@3")["data"]["version"], "3.0.1");
    // A package used once keeps its plain name.
    assert_eq!(entity(&npm, "package:kind-of")["data"]["version"], "3.2.2");
    // Transitive dependencies come from the lockfile, nested installs included.
    let transitive = npm["relationships"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["from"] == "package:is-odd@3")
        .unwrap();
    assert_eq!(transitive["id"], r#"dependency:["package:is-odd@3","dependencies","is-number"]"#);
    assert_eq!(transitive["to"], "package:is-number");
    assert_eq!(transitive["data"], json!({"type":"dependencies","version":"^6.0.0"}));
    assert_eq!(transitive["evidence"], json!([{"kind":"lockfile","source":"package-lock.json"}]));
    assert!(edges(&npm).contains(r#""package:is-even" "dependencies" "package:is-odd" null "^0.1.2" null"#));
    assert_eq!(entity(&npm, "workspace-root")["data"]["path"], ".");
    // Workspace members and external packages never share an ID prefix.
    for item in npm["entities"].as_array().unwrap() {
        let id = item["id"].as_str().unwrap();
        match item["kind"].as_str().unwrap() {
            "package" => assert!(id == "workspace-root" || id.starts_with("workspace:./"), "{id}"),
            "external-package" => assert!(id.starts_with("package:"), "{id}"),
            other => panic!("unexpected kind {other}"),
        }
    }
}

#[test]
fn every_manager_reports_the_same_graph_for_the_same_workspace() {
    let npm = edges(&manager("npm"));
    let pnpm = manager("pnpm");
    let berry = manager("yarn-berry");
    let classic = manager("yarn-classic");
    // pnpm and Berry declare workspace links with the workspace: protocol.
    let protocol = |set: BTreeSet<String>| -> BTreeSet<String> {
        set.into_iter()
            .map(|e| e.replace("\"workspace:^\"", "\"^2.0.0\"").replace("\"workspace:*\"", "\"^1.0.0\""))
            .collect()
    };
    // pnpm records what a package's dependencies resolved to, not their ranges.
    let resolved_only: BTreeSet<String> = npm
        .iter()
        .map(|e| {
            if e.starts_with("\"package:") {
                let mut fields: Vec<&str> = e.split(' ').collect();
                fields[4] = "null";
                fields.join(" ")
            } else {
                e.clone()
            }
        })
        .collect();
    assert_eq!(protocol(edges(&pnpm)), resolved_only);
    // Yarn locks no versions for peer dependencies of workspaces.
    let peer = npm.iter().find(|e| e.contains("peerDependencies")).unwrap();
    let unlocked_peer: BTreeSet<String> = npm
        .iter()
        .map(|e| {
            if e == peer {
                e.replace("\"3.0.1\"", "null").replace("package:is-odd@3", "package:is-odd")
            } else {
                e.clone()
            }
        })
        .collect();
    // Berry writes the npm: protocol on every locked range.
    let berry_ranges: BTreeSet<String> = edges(&berry)
        .into_iter()
        .map(|e| {
            if e.starts_with("\"package:") {
                e.replace("\"npm:", "\"")
            } else {
                e
            }
        })
        .collect();
    assert_eq!(protocol(berry_ranges), unlocked_peer);
    // Yarn classic ignores the negated pattern, so packages/legacy is a workspace.
    let legacy: BTreeSet<String> = edges(&classic).into_iter().filter(|e| !e.contains("./packages/legacy")).collect();
    assert_eq!(legacy, unlocked_peer);
    assert_eq!(edges(&classic).len(), npm.len() + 1);
    assert_eq!(classic["metadata"]["ignoredPatterns"], json!(["!packages/legacy"]));
    for (id, version) in [
        ("package:is-number@1", "1.1.2"),
        ("package:is-number@3", "3.0.0"),
        ("package:is-number", "6.0.0"),
        ("package:is-number@7", "7.0.0"),
    ] {
        assert_eq!(entity(&classic, id)["data"]["version"], version);
    }
    for (extraction, name, version) in [(&pnpm, "pnpm", "9.0"), (&berry, "yarn-berry", "8"), (&classic, "yarn-classic", "1")] {
        assert_eq!(extraction["metadata"]["packageManager"], name);
        assert_eq!(extraction["metadata"]["lockfileVersion"], version);
        assert_eq!(extraction["metadata"]["unresolved"], json!([]));
    }
}

#[test]
fn bun_text_lockfiles_resolve_the_same_graph_as_npm() {
    // Bun 1.4 wrote the fixture's bun.lock (registry URLs blanked, as for the default registry).
    let bun = manager("bun");
    assert_eq!(bun["metadata"]["packageManager"], "bun");
    assert_eq!(bun["metadata"]["lockfile"], "bun.lock");
    assert_eq!(bun["metadata"]["lockfileVersion"], "2");
    assert_eq!(bun["metadata"]["unresolved"], json!([]));
    // Bun records the dependencies it locked with their ranges and installs peers, as npm does.
    assert_eq!(edges(&bun), edges(&manager("npm")));
    assert_eq!(entity(&bun, "package:is-number@3")["data"]["version"], "3.0.0");
}

#[test]
fn a_version_3_bun_lockfile_resolves_the_same_graph_as_the_version_1_it_replaced() {
    // Bun 1.3.14 wrote bun-v1's bun.lock; Bun 1.4.5 then added scoped overrides, which pin what was already installed,
    // and stamped it version 3: only lockfileVersion and the object-valued overrides changed.
    let v1 = manager("bun-v1");
    let v3 = manager("bun-v3");
    assert_eq!(v1["metadata"]["lockfileVersion"], "1");
    assert_eq!(v3["metadata"]["lockfileVersion"], "3");
    assert_eq!(v3["metadata"]["unresolved"], json!([]));
    // Comparing them finds nothing changed.
    assert_eq!(v3["entities"], v1["entities"]);
    assert_eq!(v3["relationships"], v1["relationships"]);
    // Workspace, npm and workspace aliases, the git dependency and the peer all resolve.
    let edges = edges(&v3);
    for edge in [
        r#""workspace-root" "dependencies" "workspace:./packages/a" "my-a" "workspace:@repro/a@*" "1.0.0""#,
        r#""workspace:./packages/b" "dependencies" "workspace:./packages/a" "a-alias" "workspace:@repro/a@^1.0.0" "1.0.0""#,
        r#""workspace:./packages/b" "dependencies" "package:is-number@6" "old-number" "npm:is-number@^6.0.0" "6.0.0""#,
        r#""workspace:./packages/b" "dependencies" "package:isobject" null "github:jonschlinkert/isobject#3.0.1" "github:jonschlinkert/isobject#4b84330""#,
        r#""workspace:./packages/b" "peerDependencies" "package:is-number@7" null "*" "7.0.0""#,
        r#""package:is-even" "dependencies" "package:is-odd" null "^0.1.2" null"#,
    ] {
        assert!(edges.contains(edge), "missing {edge} in {edges:#?}");
    }
    // `is-even`'s scoped override installed is-odd 0.1.2 under it.
    assert_eq!(entity(&v3, "package:is-odd")["data"]["version"], "0.1.2");
}

#[test]
fn a_bun_lockfile_newer_than_the_extractor_reads_is_named_with_what_to_do() {
    let root = Scratch::new(
        "bun-newer",
        &[
            ("package.json", r#"{"name":"app","workspaces":["packages/*"]}"#),
            ("packages/a/package.json", r#"{"name":"a"}"#),
            (
                "bun.lock",
                "{\n  \"lockfileVersion\": 4,\n  \"workspaces\": { \"\": { \"name\": \"app\" }, },\n  \"packages\": {},\n}\n",
            ),
        ],
    );
    let error = format!("{:#}", extract(&root.0, json!({})).unwrap_err());
    let expected = "Cannot read bun.lock: lockfileVersion 4 is newer than this extractor reads (bun.lock versions 0 to 3). Upgrade Projections; if the newest release still can't read it, report it at https://github.com/githubnext/projections/issues with the Bun version that wrote it";
    assert_eq!(error, expected);
    // Doctor and explore say so before it runs, from the same files.
    let read = |path: &str| fs::read_to_string(root.0.join(path)).ok();
    let definition = json!({"extractor": "workspace-dependencies"});
    assert_eq!(unsupported_lockfile(&definition, &read).as_deref(), Some(expected));
    // A version it reads, or a lockfile that fails for another reason, is no finding of theirs.
    fs::write(
        root.0.join("bun.lock"),
        r#"{"lockfileVersion": 3, "workspaces": {}, "packages": {}}"#,
    )
    .unwrap();
    assert_eq!(unsupported_lockfile(&definition, &read), None);
    fs::write(root.0.join("bun.lock"), r#"{"lockfileVersion": 3, "overrides": {"a": 1}}"#).unwrap();
    assert_eq!(unsupported_lockfile(&definition, &read), None);
    let error = format!("{:#}", extract(&root.0, json!({})).unwrap_err());
    assert!(
        error.contains(r#"overrides["a"] must be a version or an object of versions"#),
        "{error}"
    );
}

#[test]
fn a_binary_bun_lockfile_leaves_versions_unresolved_and_says_why() {
    let root = Scratch::new(
        "bun-binary",
        &[
            (
                "package.json",
                r#"{"name":"app","workspaces":["packages/*"],"dependencies":{"is-number":"^7.0.0"}}"#,
            ),
            ("packages/a/package.json", r#"{"name":"a","dependencies":{"app":"workspace:*"}}"#),
            ("bun.lockb", "#!/usr/bin/env bun\nbun-lockfile-format-v0\n"),
        ],
    );
    let extraction = extract(&root.0, json!({})).unwrap();
    assert_eq!(extraction["metadata"]["packageManager"], "bun");
    assert_eq!(extraction["metadata"]["lockfile"], Value::Null);
    assert!(
        extraction["metadata"]["limitations"][0]
            .as_str()
            .unwrap()
            .contains("bun install --save-text-lockfile")
    );
    assert!(edges(&extraction).contains(r#""workspace-root" "dependencies" "package:is-number" null "^7.0.0" null"#));
    // Declared by package.json alone, Bun is still detected.
    fs::remove_file(root.0.join("bun.lockb")).unwrap();
    fs::write(root.0.join("package.json"), r#"{"name":"app","packageManager":"bun@1.2.23"}"#).unwrap();
    assert_eq!(extract(&root.0, json!({})).unwrap()["metadata"]["packageManager"], "bun");
}

struct Scratch(PathBuf);

impl Scratch {
    fn new(name: &str, files: &[(&str, &str)]) -> Self {
        let root = std::env::temp_dir().join(format!("projections-workspaces-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        for (file, content) in files {
            fs::create_dir_all(root.join(file).parent().unwrap()).unwrap();
            fs::write(root.join(file), content).unwrap();
        }
        Self(root.canonicalize().unwrap())
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn a_missing_root_manifest_is_named_as_missing_instead_of_extracting_nothing_silently() {
    let scratch = Scratch::new("missing", &[("packages/a/package.json", r#"{"name":"a"}"#)]);
    for (inputs, missing) in [(json!({}), "package.json"), (json!({"root":"web"}), "web/package.json")] {
        let cx = testing::context(
            &scratch.0,
            json!({"id":"workspace-dependencies","extractor":"workspace-dependencies","inputs":inputs}),
        );
        let extraction = cx.finish(collect(&cx).unwrap()).unwrap();
        assert_eq!(extraction["entities"], json!([]));
        assert_eq!(extraction["missingInputs"], json!([missing]));
    }
}

/// Outside Windows, `\` is a file-name character, as Git treats it: a root
/// named `back\slash` is that directory, not `back/slash`.
#[cfg(unix)]
#[test]
fn a_backslash_in_the_root_is_part_of_its_name_on_unix() {
    let scratch = Scratch::new(
        "backslash",
        &[
            ("back\\slash/package.json", r#"{"name":"root","workspaces":["packages/*"]}"#),
            ("back\\slash/packages/a/package.json", r#"{"name":"a","version":"1.0.0"}"#),
        ],
    );
    let extraction = extract(&scratch.0, json!({"root":"back\\slash"})).unwrap();
    assert_eq!(extraction["missingInputs"], Value::Null);
    entity(&extraction, "workspace:./packages/a");
}

#[test]
fn ambiguous_managers_and_unknown_workspace_links_fail_and_unnamed_packages_have_places() {
    let both = Scratch::new(
        "ambiguous",
        &[
            ("package.json", r#"{"name":"x"}"#),
            ("package-lock.json", r#"{"lockfileVersion":3,"packages":{}}"#),
            ("yarn.lock", "# yarn lockfile v1\n"),
        ],
    );
    assert!(
        extract(&both.0, json!({}))
            .unwrap_err()
            .to_string()
            .contains("several package managers")
    );
    assert_eq!(
        extract(&both.0, json!({"packageManager":"npm"})).unwrap()["metadata"]["packageManager"],
        "npm"
    );

    let link = Scratch::new("link", &[("package.json", r#"{"name":"x","dependencies":{"y":"workspace:*"}}"#)]);
    assert!(
        extract(&link.0, json!({}))
            .unwrap_err()
            .to_string()
            .contains("no workspace package is named y")
    );

    let unnamed = Scratch::new(
        "unnamed",
        &[
            (
                "package.json",
                r#"{"workspaces":["packages/{a,b}"],"devDependencies":{"typescript":"^5"}}"#,
            ),
            ("packages/a/package.json", r#"{"name":"a"}"#),
            ("packages/b/package.json", r#"{"version":"1.0.0"}"#),
        ],
    );
    // An unnamed member is identified by its directory, as every member is: named later, it is the same package.
    let extraction = extract(&unnamed.0, json!({})).unwrap();
    assert_eq!(entity(&extraction, "workspace:./packages/b")["label"], "packages/b");
    fs::write(unnamed.0.join("packages/b/package.json"), r#"{"name":"b"}"#).unwrap();
    let extraction = extract(&unnamed.0, json!({})).unwrap();
    assert_eq!(entity(&extraction, "workspace-root")["label"], "(workspace root)");
    assert_eq!(extraction["relationships"][0]["from"], "workspace-root");
    assert!(extraction["relationships"][0]["data"].get("resolved").is_none());
    assert_eq!(extraction["metadata"]["lockfile"], Value::Null);
    assert_eq!(entity(&extraction, "workspace:./packages/b")["label"], "b");
}

#[test]
fn a_nested_workspace_root_reads_its_own_lockfile() {
    let root = fixture("pnpm");
    let scratch = Scratch::new("nested", &[]);
    let copy = scratch.0.join("web");
    for file in repository_files(&root).unwrap() {
        fs::create_dir_all(copy.join(&file).parent().unwrap()).unwrap();
        fs::copy(root.join(&file), copy.join(&file)).unwrap();
    }
    let nested = extract(&scratch.0, json!({"root":"web"})).unwrap();
    assert_eq!(edges(&nested), edges(&manager("pnpm")));
    assert_eq!(nested["metadata"]["lockfile"], "web/pnpm-lock.yaml");
}

/// pnpm 11's boot document: config dependencies and the pnpm version, written
/// before the project lockfile.
const PNPM_11_BOOT: &str = "---
lockfileVersion: '9.0'

importers:

  .:
    configDependencies:
      '@acme/pnpm-plugin':
        specifier: 1.0.0
        version: 1.0.0
    packageManagerDependencies:
      pnpm:
        specifier: 11.20.0
        version: 11.20.0

packages:

  '@acme/pnpm-plugin@1.0.0':
    resolution: {integrity: sha512-NcdALwpXkTm5Zvvbk7owOUSvVvBKDgKP5/ewfXEznmQFfs4ZRmanOeKBTjRVjka3QFoN6XJ+9F3USqfHqTaU5w==}

  pnpm@11.20.0:
    resolution: {integrity: sha512-NcdALwpXkTm5Zvvbk7owOUSvVvBKDgKP5/ewfXEznmQFfs4ZRmanOeKBTjRVjka3QFoN6XJ+9F3USqfHqTaU5w==}
    hasBin: true

snapshots:

  '@acme/pnpm-plugin@1.0.0': {}

  pnpm@11.20.0: {}
";

#[test]
fn a_pnpm_boot_document_before_the_project_lockfile_is_skipped() {
    let root = fixture("pnpm");
    let scratch = Scratch::new("boot", &[]);
    for file in repository_files(&root).unwrap() {
        fs::create_dir_all(scratch.0.join(&file).parent().unwrap()).unwrap();
        fs::copy(root.join(&file), scratch.0.join(&file)).unwrap();
    }
    let project = fs::read_to_string(root.join("pnpm-lock.yaml")).unwrap();
    fs::write(scratch.0.join("pnpm-lock.yaml"), format!("{PNPM_11_BOOT}---\n{project}")).unwrap();
    let two_documents = extract(&scratch.0, json!({})).unwrap();
    let single = manager("pnpm");
    assert_eq!(edges(&two_documents), edges(&single));
    assert_eq!(two_documents["entities"], single["entities"]);
    assert_eq!(two_documents["metadata"]["unresolved"], json!([]));
}

/// The edges of `tests/fixtures/{pnpm,bun}-workspace-alias`: every `workspace:<name>@<range>` alias pnpm and Bun
/// accept (scoped and unscoped names and keys; `*`, `^`, `~`, an exact version, a range and no range after the `@`;
/// every dependency kind), each pointing at the package it names with its key as the alias, and a `workspace:plain`
/// dependency keyed `plain`, which is no alias. `resolved` is each linked member's version.
fn workspace_alias_edges(resolved: bool) -> BTreeSet<String> {
    let version = |v: &str| if resolved { format!("\"{v}\"") } else { "null".to_owned() };
    let (app, plain) = (version("1.0.0"), version("2.0.0"));
    [
        format!(r#""workspace-root" "dependencies" "workspace:./packages/app" "app" "workspace:@scope/app@*" {app}"#),
        format!(r#""workspace:./packages/web" "dependencies" "workspace:./packages/app" "app" "workspace:@scope/app@^1.0.0" {app}"#),
        format!(r#""workspace:./packages/web" "dependencies" "workspace:./packages/plain" "@other/plain" "workspace:plain@*" {plain}"#),
        format!(r#""workspace:./packages/web" "dependencies" "workspace:./packages/plain" null "workspace:plain" {plain}"#),
        format!(r#""workspace:./packages/web" "devDependencies" "workspace:./packages/app" "@other/app" "workspace:@scope/app@*" {app}"#),
        format!(r#""workspace:./packages/web" "devDependencies" "workspace:./packages/app" "dev-app" "workspace:@scope/app@1.0.0" {app}"#),
        format!(r#""workspace:./packages/web" "devDependencies" "workspace:./packages/plain" "plain-caret" "workspace:plain@^" {plain}"#),
        format!(r#""workspace:./packages/web" "optionalDependencies" "workspace:./packages/app" "opt-app" "workspace:@scope/app@" {app}"#),
        format!(
            r#""workspace:./packages/web" "optionalDependencies" "workspace:./packages/plain" "opt-plain" "workspace:plain@~" {plain}"#
        ),
        format!(
            r#""workspace:./packages/web" "peerDependencies" "workspace:./packages/plain" "peer-plain" "workspace:plain@^2.0.0" {plain}"#
        ),
    ]
    .into_iter()
    .collect()
}

#[test]
fn pnpm_and_bun_workspace_aliases_point_at_the_package_they_name() {
    // pnpm 11.29 and Bun 1.4.5 wrote the fixtures' lockfiles; each links every alias to the member it names.
    for (name, manager_name, lockfile) in [
        ("pnpm-workspace-alias", "pnpm", "pnpm-lock.yaml"),
        ("bun-workspace-alias", "bun", "bun.lock"),
    ] {
        let locked = manager(name);
        assert_eq!(locked["metadata"]["packageManager"], manager_name);
        assert_eq!(locked["metadata"]["unresolved"], json!([]));
        assert_eq!(edges(&locked), workspace_alias_edges(true), "{name}");
        // Without the lockfile, each alias points at the same member, without a resolved version.
        let root = fixture(name);
        let scratch = Scratch::new(&format!("{name}-unlocked"), &[]);
        for file in repository_files(&root).unwrap().into_iter().filter(|f| f != lockfile) {
            fs::create_dir_all(scratch.0.join(&file).parent().unwrap()).unwrap();
            fs::copy(root.join(&file), scratch.0.join(&file)).unwrap();
        }
        let unlocked = extract(&scratch.0, json!({"packageManager":manager_name})).unwrap();
        assert_eq!(edges(&unlocked), workspace_alias_edges(false), "{name} without {lockfile}");
    }
}

/// The reproduction in issue #852, with the lockfile pnpm writes for it and without one.
#[test]
fn a_pnpm_workspace_alias_resolves_to_the_package_it_names_with_and_without_the_lockfile() {
    const LOCK: &str = "lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      app:
        specifier: workspace:@scope/app@*
        version: link:packages/app

  packages/app: {}
";
    let root = Scratch::new(
        "issue-852",
        &[
            (
                "package.json",
                r#"{ "name": "root", "private": true, "dependencies": { "app": "workspace:@scope/app@*" } }"#,
            ),
            ("pnpm-workspace.yaml", "packages:\n  - packages/*\n"),
            ("packages/app/package.json", r#"{ "name": "@scope/app", "version": "1.0.0" }"#),
            ("pnpm-lock.yaml", LOCK),
        ],
    );
    let declared = |extraction: &Value| {
        let relationships = extraction["relationships"].as_array().unwrap();
        assert_eq!(relationships.len(), 1, "{extraction}");
        let relationship = &relationships[0];
        assert_eq!(relationship["id"], r#"dependency:[".","dependencies","app"]"#);
        assert_eq!(
            (relationship["from"].as_str(), relationship["to"].as_str()),
            (Some("workspace-root"), Some("workspace:./packages/app"))
        );
        relationship["data"].clone()
    };
    let locked = extract(&root.0, json!({})).unwrap();
    assert_eq!(
        declared(&locked),
        json!({"type":"dependencies","version":"workspace:@scope/app@*","alias":"app","resolved":"1.0.0"})
    );
    assert_eq!(locked["metadata"]["unresolved"], json!([]));
    fs::remove_file(root.0.join("pnpm-lock.yaml")).unwrap();
    assert_eq!(
        declared(&extract(&root.0, json!({})).unwrap()),
        json!({"type":"dependencies","version":"workspace:@scope/app@*","alias":"app"})
    );
}

#[test]
fn a_workspace_alias_naming_no_workspace_package_fails_and_says_why() {
    // (case, workspace file, root manifest fields, the dependency's range, what the failure says)
    let cases = [
        (
            "unknown",
            "pnpm-workspace.yaml",
            "",
            "workspace:nope@*",
            "package.json: dependencies.app uses the workspace: protocol, but no workspace package is named nope",
        ),
        (
            "no-range",
            "pnpm-workspace.yaml",
            "",
            "workspace:@scope/app",
            "no workspace package is named app. To install @scope/app under the name app, give the alias a range: workspace:@scope/app@*",
        ),
        (
            "yarn",
            "",
            r#""packageManager":"yarn@4.9.0","workspaces":["packages/*"],"#,
            "workspace:@scope/app@*",
            "no workspace package is named app. workspace:@scope/app@* installs @scope/app under the name app, an alias pnpm and Bun accept but yarn-berry doesn't",
        ),
        (
            "npm",
            "",
            r#""workspaces":["packages/*"],"#,
            "workspace:@scope/app@*",
            "an alias pnpm and Bun accept but npm doesn't",
        ),
    ];
    for (case, workspace_file, fields, range, message) in cases {
        let manifest = format!(r#"{{"name":"root",{fields}"dependencies":{{"app":"{range}"}}}}"#);
        let mut files = vec![
            ("package.json", manifest.as_str()),
            ("packages/app/package.json", r#"{"name":"@scope/app","version":"1.0.0"}"#),
        ];
        if !workspace_file.is_empty() {
            files.push((workspace_file, "packages:\n  - packages/*\n"));
        }
        let root = Scratch::new(&format!("alias-{case}"), &files);
        let error = format!("{:#}", extract(&root.0, json!({})).unwrap_err());
        assert!(error.contains(message), "{case}: {error}");
    }
}

#[test]
fn pnpm_catalog_specifiers_resolve_through_a_pnpm_12_lockfile() {
    let pnpm = manager("pnpm-catalog");
    assert_eq!(pnpm["metadata"]["lockfileVersion"], "9.0");
    assert_eq!(pnpm["metadata"]["unresolved"], json!([]));
    // The boot document's packages are pnpm's own, not the project's.
    assert!(!pnpm.to_string().contains("package:pnpm"));
    let edges = edges(&pnpm);
    for edge in [
        r#""workspace:./packages/app" "dependencies" "package:is-number" null "catalog:" "7.0.0""#,
        r#""workspace:./packages/app" "dependencies" "package:is-odd" null "catalog:legacy" "3.0.1""#,
        r#""workspace:./packages/lib" "dependencies" "package:is-number" null "catalog:default" "7.0.0""#,
        r#""workspace:./packages/app" "dependencies" "workspace:./packages/lib" null "workspace:*" "1.0.0""#,
        r#""package:is-odd" "dependencies" "package:is-number@6" null null null"#,
    ] {
        assert!(edges.contains(edge), "missing {edge} in {edges:#?}");
    }
}

fn ids(extraction: &Value, collection: &str) -> Vec<String> {
    extraction[collection]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["id"].as_str().unwrap().to_owned())
        .collect()
}

#[test]
fn a_root_named_as_a_member_keeps_its_place_and_the_name_is_the_member_s() {
    let root = Scratch::new(
        "root-name",
        &[
            (
                "package.json",
                r#"{"name":"superego","private":true,"workspaces":["app","cli"],"devDependencies":{"typescript":"^5"}}"#,
            ),
            (
                "app/package.json",
                r#"{"name":"superego","version":"1.0.0","dependencies":{"left-pad":"^1"}}"#,
            ),
            ("cli/package.json", r#"{"name":"cli","dependencies":{"superego":"*"}}"#),
        ],
    );
    let extraction = extract(&root.0, json!({})).unwrap();
    let mut members: Vec<String> = ids(&extraction, "entities")
        .into_iter()
        .filter(|id| !id.starts_with("package:"))
        .collect();
    members.sort();
    assert_eq!(members, ["workspace-root", "workspace:./app", "workspace:./cli"]);
    assert_eq!(entity(&extraction, "workspace-root")["label"], "superego");
    assert_eq!(entity(&extraction, "workspace:./app")["label"], "superego");
    let relationships = ids(&extraction, "relationships");
    for id in [
        r#"dependency:[".","devDependencies","typescript"]"#,
        r#"dependency:["./app","dependencies","left-pad"]"#,
    ] {
        assert!(relationships.iter().any(|item| item == id), "{relationships:?}");
    }
    // A reference to the name is to the member.
    let link = extraction["relationships"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["from"] == "workspace:./cli")
        .unwrap();
    assert_eq!(link["to"], "workspace:./app");
}

#[test]
fn an_unnamed_member_is_identified_by_its_directory() {
    let root = Scratch::new(
        "unnamed-member",
        &[
            ("package.json", r#"{"name":"codeql-action","workspaces":["pr-checks"]}"#),
            ("pr-checks/package.json", r#"{"private":true,"dependencies":{"yaml":"^2"}}"#),
        ],
    );
    let extraction = extract(&root.0, json!({})).unwrap();
    let member = entity(&extraction, "workspace:./pr-checks");
    assert_eq!(
        (member["label"].as_str(), member["data"]["path"].as_str()),
        (Some("pr-checks"), Some("pr-checks"))
    );
    assert!(entity(&extraction, "workspace-root")["data"]["workspaceMember"] == true);
    assert!(
        ids(&extraction, "relationships").contains(&r#"dependency:["./pr-checks","dependencies","yaml"]"#.to_owned()),
        "{extraction}"
    );
}

#[test]
fn two_members_with_one_name_name_both_manifests_where_the_manager_refuses_them() {
    let root = Scratch::new(
        "duplicate-names",
        &[
            ("package.json", r#"{"private":true,"workspaces":["a","b"]}"#),
            ("a/package.json", r#"{"name":"shared"}"#),
            ("b/package.json", r#"{"name":"shared"}"#),
        ],
    );
    let error = extract(&root.0, json!({})).unwrap_err().to_string();
    assert!(
        error.contains("Duplicate workspace package name \"shared\": a/package.json and b/package.json both use it"),
        "{error}"
    );
}

/// pnpm keeps every member when two share a name (test fixtures that are never published), and links a dependency on
/// the name to the one the lockfile records.
#[test]
fn pnpm_members_sharing_a_name_are_identified_by_their_directories() {
    const LOCK: &str = "lockfileVersion: '9.0'

importers:

  .: {}

  app:
    dependencies:
      mylib:
        specifier: workspace:*
        version: link:../fixtures/a

  fixtures/a: {}

  fixtures/b: {}

  tool:
    dependencies:
      mylib:
        specifier: ^3.0.0
        version: 3.0.0

packages:

  mylib@3.0.0:
    resolution: {integrity: sha512-NcdALwpXkTm5Zvvbk7owOUSvVvBKDgKP5/ewfXEznmQFfs4ZRmanOeKBTjRVjka3QFoN6XJ+9F3USqfHqTaU5w==}

snapshots:

  mylib@3.0.0: {}
";
    let files = [
        ("package.json", r#"{"name":"root","private":true}"#),
        ("pnpm-workspace.yaml", "packages:\n  - app\n  - tool\n  - fixtures/*\n"),
        ("app/package.json", r#"{"name":"app","dependencies":{"mylib":"workspace:*"}}"#),
        (
            "fixtures/a/package.json",
            r#"{"name":"mylib","version":"1.0.0","private":true,"dependencies":{"left-pad":"^1"}}"#,
        ),
        ("fixtures/b/package.json", r#"{"name":"mylib","version":"2.0.0","private":true}"#),
        ("tool/package.json", r#"{"name":"tool","dependencies":{"mylib":"^3.0.0"}}"#),
        ("pnpm-lock.yaml", LOCK),
    ];
    let root = Scratch::new("pnpm-duplicate-names", &files);
    let extraction = extract(&root.0, json!({})).unwrap();
    for (id, path) in [("workspace:./fixtures/a", "fixtures/a"), ("workspace:./fixtures/b", "fixtures/b")] {
        let member = entity(&extraction, id);
        assert_eq!(
            (member["label"].as_str(), member["data"]["path"].as_str()),
            (Some("mylib"), Some(path))
        );
    }
    assert!(!ids(&extraction, "entities").contains(&"workspace:mylib".to_owned()));
    assert!(
        ids(&extraction, "relationships").contains(&r#"dependency:["./fixtures/a","dependencies","left-pad"]"#.to_owned()),
        "{extraction}"
    );
    let from = |extraction: &Value, member: &str| {
        extraction["relationships"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["from"] == member)
            .unwrap()
            .clone()
    };
    let link = |extraction: &Value| from(extraction, "workspace:./app")["to"].clone();
    // The lockfile links the lower version, so that is the one.
    assert_eq!(link(&extraction), "workspace:./fixtures/a");
    // A version the lockfile installs from the registry is that package, not a member.
    let installed = from(&extraction, "workspace:./tool");
    assert_eq!(
        (installed["to"].as_str(), installed["data"]["resolved"].as_str()),
        (Some("package:mylib"), Some("3.0.0"))
    );
    let limitations = extraction["metadata"]["limitations"].to_string();
    assert!(limitations.contains(r#"\"mylib\" (fixtures/a, fixtures/b)"#), "{limitations}");

    // Without a lockfile, as pnpm resolves it: any version is the highest, and an exact version is that member.
    fs::remove_file(root.0.join("pnpm-lock.yaml")).unwrap();
    assert_eq!(link(&extract(&root.0, json!({})).unwrap()), "workspace:./fixtures/b");
    fs::write(
        root.0.join("app/package.json"),
        r#"{"name":"app","dependencies":{"mylib":"workspace:1.0.0"}}"#,
    )
    .unwrap();
    assert_eq!(link(&extract(&root.0, json!({})).unwrap()), "workspace:./fixtures/a");
    // An alias of the shared name picks by the version after the name, as pnpm does.
    for (range, member) in [
        ("workspace:mylib@*", "workspace:./fixtures/b"),
        ("workspace:mylib@1.0.0", "workspace:./fixtures/a"),
    ] {
        let manifest = format!(r#"{{"name":"app","dependencies":{{"lib":"{range}"}}}}"#);
        fs::write(root.0.join("app/package.json"), manifest).unwrap();
        let extraction = extract(&root.0, json!({})).unwrap();
        assert_eq!(link(&extraction), member, "{range}");
        assert_eq!(from(&extraction, "workspace:./app")["data"]["alias"], "lib");
    }
}

#[test]
fn a_manifest_with_a_byte_order_mark_reads_as_node_reads_it() {
    let scratch = Scratch::new(
        "bom",
        &[
            ("package.json", r#"{"name":"x","workspaces":["packages/*"]}"#),
            ("packages/a/package.json", "\u{feff}{\"name\":\"a\"}"),
        ],
    );
    let extraction = extract(&scratch.0, json!({})).unwrap();
    assert_eq!(entity(&extraction, "workspace:./packages/a")["label"], "a");
}

/// A workspace whose `ui` member declares `ui` (its manifest's text) beside `reports` and `db`.
fn lined_workspace(name: &str, ui: &str) -> Scratch {
    Scratch::new(
        name,
        &[
            ("package.json", "{\n  \"name\": \"root\",\n  \"workspaces\": [\"packages/*\"]\n}\n"),
            ("packages/ui/package.json", ui),
            ("packages/reports/package.json", r#"{"name":"@acme/reports"}"#),
            ("packages/db/package.json", r#"{"name":"@acme/db"}"#),
        ],
    )
}

fn manifest_line(extraction: &Value, collection: &str, id: &str) -> Value {
    let item = extraction[collection]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == id)
        .unwrap();
    item["evidence"][0]["location"]["line"].clone()
}

#[test]
fn manifest_evidence_is_at_each_key_s_line_and_a_key_that_moves_is_no_change() {
    const REPORTS: &str = r#"dependency:["./packages/ui","dependencies","@acme/reports"]"#;
    const DB: &str = r#"dependency:["./packages/ui","dependencies","@acme/db"]"#;
    let before = lined_workspace(
        "lines-before",
        "{\n  \"name\": \"@acme/ui\",\n  \"dependencies\": {\n    \"@acme/db\": \"*\",\n    \"@acme/reports\": \"*\"\n  }\n}\n",
    );
    let after = lined_workspace(
        "lines-after",
        "{\n  \"description\": \"The UI\",\n  \"name\": \"@acme/ui\",\n  \"dependencies\": {\n    \"@acme/reports\": \"*\",\n    \"@acme/db\": \"*\"\n  }\n}\n",
    );
    let base = extract(&before.0, json!({})).unwrap();
    let head = extract(&after.0, json!({})).unwrap();
    assert_eq!(manifest_line(&base, "entities", "workspace:./packages/ui"), 2);
    assert_eq!(manifest_line(&base, "relationships", DB), 4);
    assert_eq!(manifest_line(&base, "relationships", REPORTS), 5);
    assert_eq!(manifest_line(&head, "entities", "workspace:./packages/ui"), 3);
    assert_eq!(manifest_line(&head, "relationships", REPORTS), 5);
    assert_eq!(manifest_line(&head, "relationships", DB), 6);
    assert_eq!(manifest_line(&base, "entities", "workspace-root"), 2);
    // A one-line manifest's keys are all on its first line.
    assert_eq!(manifest_line(&base, "entities", "workspace:./packages/db"), 1);
    let comparison = projections_comparator_default::compare(&base, &head, &json!({})).unwrap();
    assert_eq!(comparison["changes"], json!([]), "{comparison:#}");
}

#[test]
fn lockfiles_and_workspace_files_with_a_byte_order_mark_read_as_their_managers_read_them() {
    const BOM: &str = "\u{feff}";
    let npm = Scratch::new(
        "bom-npm",
        &[
            (
                "package.json",
                &format!(r#"{BOM}{{"name":"x","dependencies":{{"is-number":"^7.0.0"}}}}"#),
            ),
            (
                "package-lock.json",
                &format!(r#"{BOM}{{"lockfileVersion":3,"packages":{{"":{{"name":"x"}},"node_modules/is-number":{{"version":"7.0.0"}}}}}}"#),
            ),
        ],
    );
    let extraction = extract(&npm.0, json!({})).unwrap();
    assert_eq!(entity(&extraction, "package:is-number")["data"]["version"], "7.0.0");
    // A fixture package like vite's `playground/resolve/utf8-bom-package`, a member through pnpm-workspace.yaml.
    let pnpm = Scratch::new(
        "bom-pnpm",
        &[
            ("package.json", r#"{"name":"x","packageManager":"pnpm@10.0.0"}"#),
            ("pnpm-workspace.yaml", &format!("{BOM}packages:\n  - playground/**\n")),
            (
                "playground/resolve/utf8-bom-package/package.json",
                &format!(r#"{BOM}{{"name":"@vitejs/test-utf8-bom-package"}}"#),
            ),
        ],
    );
    let extraction = extract(&pnpm.0, json!({})).unwrap();
    assert_eq!(
        entity(&extraction, "workspace:./playground/resolve/utf8-bom-package")["data"]["path"],
        "playground/resolve/utf8-bom-package"
    );
}

/// pnpm matches each workspace pattern against manifests, appending `/package.{json,yaml,json5}` to it
/// (https://github.com/pnpm/pnpm/blob/v10.33.0/fs/find-packages/src/index.ts#L67-L73), so a `dir/**` pattern selects
/// `dir` too, as in vite's `playground/**` and `packages/**/__tests__/**`.
#[test]
fn pnpm_selects_the_directory_a_globstar_pattern_starts_at() {
    let root = Scratch::new(
        "globstar-base",
        &[
            ("package.json", r#"{"name":"root","packageManager":"pnpm@10.0.0"}"#),
            (
                "pnpm-workspace.yaml",
                "packages:\n  - packages/*\n  - playground/**\n  - packages/**/__tests__/**\n  - '!packages/vite/src/__tests__/fixtures/**'\n",
            ),
            ("packages/vite/package.json", r#"{"name":"vite"}"#),
            ("packages/vite/src/__tests__/package.json", r#"{"name":"unit"}"#),
            ("packages/vite/src/__tests__/fixtures/package.json", r#"{"name":"excluded"}"#),
            ("packages/vite/src/__tests__/fixtures/a/package.json", r#"{"name":"excluded-a"}"#),
            ("playground/package.json", r#"{"name":"playground"}"#),
            ("playground/alias/package.json", r#"{"name":"alias"}"#),
        ],
    );
    let extraction = extract(&root.0, json!({})).unwrap();
    let paths: BTreeSet<&str> = extraction["entities"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["kind"] == "package")
        .filter_map(|e| e["data"]["path"].as_str())
        .collect();
    assert_eq!(
        paths,
        BTreeSet::from([
            ".",
            "packages/vite",
            "packages/vite/src/__tests__",
            "playground",
            "playground/alias"
        ])
    );
}

/// A member's identity is its place in the workspace, so another member taking its name (a rename onto it, or a copy
/// pnpm accepts), or the root's, leaves every other package's entity and relationship IDs as they were.
#[test]
fn a_name_another_member_takes_changes_no_other_package_s_identity() {
    let revision = |b_name: &str| {
        let manifest = format!(r#"{{"name":"{b_name}","version":"2.0.0","dependencies":{{"left-pad":"^1"}}}}"#);
        let root = Scratch::new(
            &format!("identity-{b_name}"),
            &[
                (
                    "package.json",
                    r#"{"name":"acme","private":true,"devDependencies":{"typescript":"^5"}}"#,
                ),
                ("pnpm-workspace.yaml", "packages:\n  - a\n  - b\n"),
                (
                    "a/package.json",
                    r#"{"name":"alpha","version":"1.0.0","dependencies":{"is-number":"^7"}}"#,
                ),
                ("b/package.json", &manifest),
            ],
        );
        extract(&root.0, json!({})).unwrap()
    };
    let identities = |extraction: &Value| {
        let mut all = [ids(extraction, "entities"), ids(extraction, "relationships")].concat();
        all.sort();
        all
    };
    let before = revision("beta");
    // b renamed onto a's name, then onto the root's: only b's label changes, never an ID.
    for taken in ["alpha", "acme"] {
        let after = revision(taken);
        assert_eq!(identities(&after), identities(&before), "b named {taken}");
        assert_eq!(entity(&after, "workspace:./b")["label"], taken);
        assert_eq!(entity(&after, "workspace:./a")["label"], "alpha");
        assert_eq!(entity(&after, "workspace-root")["label"], "acme");
    }
}
