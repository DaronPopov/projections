//! Synthetic Composer repositories, written in the format Composer writes (the references are placeholders):
//!
//! - `storefront/v1` and `v2`: an application whose `packages/*` path repository installs its own packages, locked
//!   together in the root's `composer.lock`. Between them Guzzle, Monolog and their PSR packages move up, PHPUnit
//!   crosses a major version, Mockery leaves, a `search` package arrives with the Meilisearch client, and the
//!   application asks for PHP 8.3 and `ext-mbstring`.
//! - `framework`: a split monorepo with no lockfile, whose root replaces the packages under `src/`, beside test
//!   fixtures and a committed `vendor` directory that aren't projects.
//!
//! Manifests and lockfiles are committed as `*.fixture`, so GitHub's dependency graph doesn't read their pins as this
//! repository's own. Regenerate the golden extraction with
//! `PROJECTIONS_UPDATE_GOLDEN=1 cargo test -p projections-extractor-composer-dependencies`.

use projections_extractor_composer_dependencies::collect;
use projections_extractor_sdk::testing::{self, golden};
use projections_extractor_sdk::{Context, repository_files};
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};

fn committed() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

/// A copy of the fixture `name` with each `*.fixture` file under its real name.
fn fixture(name: &str) -> tempfile::TempDir {
    fn copy(from: &Path, to: &Path) {
        for entry in fs::read_dir(from).unwrap() {
            let entry = entry.unwrap();
            let name = entry.file_name().into_string().unwrap();
            if entry.file_type().unwrap().is_dir() {
                fs::create_dir_all(to.join(&name)).unwrap();
                copy(&entry.path(), &to.join(&name));
            } else {
                fs::copy(entry.path(), to.join(name.strip_suffix(".fixture").unwrap_or(&name))).unwrap();
            }
        }
    }
    let copied = tempfile::tempdir().unwrap();
    copy(&committed().join(name), copied.path());
    copied
}

fn extract_at(root: &Path, inputs: Value) -> Value {
    let files = repository_files(root).unwrap();
    let definition = json!({"id": "composer", "extractor": "composer-dependencies", "inputs": inputs});
    let cx: Context = testing::context(root, definition).with_files(files);
    testing::extract(&cx, collect).unwrap()
}

fn extract(name: &str) -> Value {
    let fixture = fixture(name);
    extract_at(fixture.path(), json!({}))
}

fn entity<'a>(extraction: &'a Value, id: &str) -> &'a Value {
    extraction["entities"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entity| entity["id"] == id)
        .unwrap_or_else(|| panic!("no entity {id}"))
}

fn edge<'a>(extraction: &'a Value, from: &str, to: &str) -> Option<&'a Value> {
    extraction["relationships"]
        .as_array()
        .unwrap()
        .iter()
        .find(|relationship| relationship["from"] == from && relationship["to"] == to)
}

fn ids(extraction: &Value, kind: &str) -> Vec<String> {
    extraction["entities"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|entity| entity["kind"] == kind)
        .map(|entity| entity["id"].as_str().unwrap().to_owned())
        .collect()
}

#[test]
fn reads_a_monorepo_s_projects_and_the_lockfile_that_installs_them() {
    let extraction = extract("storefront/v2");
    golden(&committed().join("storefront.expected.json"), &extraction);
    assert_eq!(
        ids(&extraction, "project"),
        [
            "project:.",
            "project:packages%2Fbilling",
            "project:packages%2Fcatalog",
            "project:packages%2Fsearch",
            "project:packages%2Fsupport"
        ]
    );
    // The path repository's packages are the projects themselves, resolved with the root's lockfile.
    let billing = edge(&extraction, "project:.", "project:packages%2Fbilling").unwrap();
    assert_eq!(
        (&billing["kind"], &billing["data"]),
        (&json!("depends-on"), &json!({"version": "@dev", "resolved": "dev-main"}))
    );
    assert_eq!(
        entity(&extraction, "project:packages%2Fbilling")["data"]["lockfile"],
        "composer.lock"
    );
    let money = edge(&extraction, "project:packages%2Fbilling", "package:moneyphp%2Fmoney").unwrap();
    assert_eq!(money["data"], json!({"version": "^4.3", "resolved": "v4.6.0"}));
    assert!(edge(&extraction, "project:packages%2Fsearch", "project:packages%2Fsupport").is_some());
    assert!(
        !ids(&extraction, "package").iter().any(|id| id.contains("acme")),
        "local packages aren't packages"
    );
    assert_eq!(extraction["metadata"]["lockfiles"], json!(["composer.lock"]));
    assert_eq!(extraction["metadata"]["unresolved"], json!([]));
}

#[test]
fn require_dev_draws_development_dependencies_and_packages_dev_are_marked() {
    let extraction = extract("storefront/v2");
    let phpunit = edge(&extraction, "project:.", "package:phpunit%2Fphpunit").unwrap();
    assert_eq!(phpunit["kind"], "devDependencies");
    assert_eq!(phpunit["label"], "^11.5");
    assert_eq!(
        edge(&extraction, "project:.", "package:monolog%2Fmonolog").unwrap()["kind"],
        "depends-on"
    );
    assert_eq!(entity(&extraction, "package:phpunit%2Fphpunit")["data"]["dev"], true);
    // A path package's require-dev isn't what the root's lockfile resolved: Composer never installs it from there.
    let borrowed = edge(&extraction, "project:packages%2Fbilling", "package:phpunit%2Fphpunit").unwrap();
    assert_eq!(
        (&borrowed["kind"], &borrowed["data"]),
        (&json!("devDependencies"), &json!({"version": "^10.5"}))
    );
    assert_eq!(entity(&extraction, "package:monolog%2Fmonolog")["data"].get("dev"), None);
    // A locked package's own requirements are runtime ones, transitive packages included.
    let version = edge(&extraction, "package:phpunit%2Fphpunit", "package:sebastian%2Fversion").unwrap();
    assert_eq!(
        (&version["kind"], &version["data"]["version"]),
        (&json!("depends-on"), &json!("^5.0.2"))
    );
}

#[test]
fn platform_requirements_are_project_data_not_packages() {
    let extraction = extract("storefront/v2");
    let root = entity(&extraction, "project:.");
    assert_eq!(root["data"]["php"], "^8.3");
    assert_eq!(root["data"]["platform"], json!(["ext-intl *", "ext-mbstring *"]));
    assert_eq!(root["data"]["platformDev"], json!(["ext-xdebug *"]));
    let platform = ["php", "ext-intl", "ext-json", "ext-bcmath", "ext-dom", "composer-plugin-api"];
    for package in extraction["entities"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|entity| entity["kind"] == "package")
    {
        assert!(!platform.contains(&package["label"].as_str().unwrap()), "{package}");
    }
}

#[test]
fn provided_and_replaced_names_resolve_to_what_stands_in_for_them() {
    let extraction = extract("storefront/v2");
    // psr/log-implementation is what Monolog provides.
    let implementation = edge(&extraction, "project:packages%2Fcatalog", "package:monolog%2Fmonolog").unwrap();
    assert_eq!(implementation["data"]["version"], "^1.0 || ^2.0 || ^3.0");
    // The root replaces symfony/polyfill-php80 without a project of that name: nothing installs it.
    assert_eq!(
        entity(&extraction, "project:.")["data"]["replace"],
        json!(["symfony/polyfill-php80 *"])
    );
    assert!(!ids(&extraction, "package").iter().any(|id| id.contains("polyfill")));
}

#[test]
fn a_comparison_s_versions_move_on_the_same_packages() {
    let (before, after) = (extract("storefront/v1"), extract("storefront/v2"));
    for (id, old, new) in [
        ("package:guzzlehttp%2Fguzzle", "7.8.1", "7.9.2"),
        ("package:phpunit%2Fphpunit", "10.5.5", "11.5.2"),
        ("package:monolog%2Fmonolog", "3.5.0", "3.8.1"),
    ] {
        assert_eq!(
            (&entity(&before, id)["data"]["version"], &entity(&after, id)["data"]["version"]),
            (&json!(old), &json!(new)),
            "{id}"
        );
    }
    assert_eq!(entity(&before, "project:.")["data"]["php"], "^8.2");
    assert!(ids(&before, "package").contains(&"package:mockery%2Fmockery".to_owned()));
    assert!(!ids(&after, "package").contains(&"package:mockery%2Fmockery".to_owned()));
}

#[test]
fn without_a_lockfile_replace_links_a_split_monorepo_s_packages() {
    let extraction = extract("framework");
    // Test fixtures and installed packages aren't projects.
    assert_eq!(
        ids(&extraction, "project"),
        [
            "project:.",
            "project:src%2FFoundation%2FHttp",
            "project:src%2FFoundation%2FQueue",
            "project:src%2FFoundation%2FSupport"
        ]
    );
    let replaces = edge(&extraction, "project:.", "project:src%2FFoundation%2FSupport").unwrap();
    assert_eq!(
        (&replaces["kind"], &replaces["label"]),
        (&json!("replaces"), &json!("self.version"))
    );
    // A package requiring a replaced name requires the project of that name.
    let support = edge(&extraction, "project:src%2FFoundation%2FHttp", "project:src%2FFoundation%2FSupport").unwrap();
    assert_eq!(support["data"], json!({"version": "^2.0"}));
    // Without a lockfile, a requirement is its constraint: a package with no version and nothing of its own.
    let console = edge(&extraction, "project:.", "package:symfony%2Fconsole").unwrap();
    assert_eq!(console["data"], json!({"version": "^7.0"}));
    assert_eq!(entity(&extraction, "package:symfony%2Fconsole")["data"], json!({}));
    assert_eq!(
        edge(&extraction, "project:src%2FFoundation%2FQueue", "package:acme%2Ftesting").unwrap()["kind"],
        "devDependencies"
    );
    let root = entity(&extraction, "project:.");
    assert_eq!(root["data"]["provide"], json!(["psr/container-implementation 1.1|2.0"]));
    assert_eq!(root["data"].get("replace"), None, "every replaced name is a project");
    // Nothing is locked, so nothing is unresolved.
    assert_eq!(
        extraction["metadata"],
        json!({"lockfiles": [], "unresolved": [], "limitations": extraction["metadata"]["limitations"]})
    );
}

#[test]
fn packages_without_a_path_repository_or_replace_are_installed_ones() {
    let fixture = fixture("framework");
    let manifest = fixture.path().join("composer.json");
    let text = fs::read_to_string(&manifest).unwrap();
    let start = text.find("\"replace\"").unwrap();
    let end = start + text[start..].find('}').unwrap() + 1;
    fs::write(&manifest, format!("{}\"replace\": {{}}{}", &text[..start], &text[end..])).unwrap();
    let extraction = extract_at(fixture.path(), json!({}));
    assert!(edge(&extraction, "project:src%2FFoundation%2FHttp", "package:acme%2Fsupport").is_some());
    assert!(edge(&extraction, "project:src%2FFoundation%2FHttp", "project:src%2FFoundation%2FSupport").is_none());
}

#[test]
fn a_lockfile_out_of_date_keeps_its_packages_and_names_what_it_lacks() {
    let fixture = fixture("storefront/v2");
    let manifest = fixture.path().join("composer.json");
    let text = fs::read_to_string(&manifest).unwrap();
    let text = text.replace(
        "\"monolog/monolog\": \"^3.8\"",
        "\"monolog/monolog\": \"^3.8\",\n        \"nesbot/carbon\": \"^3.0\"",
    );
    let text = text.replace("\"guzzlehttp/guzzle\": \"^7.9\",\n", "");
    fs::write(&manifest, text).unwrap();
    let extraction = extract_at(fixture.path(), json!({}));
    assert_eq!(extraction["metadata"]["unresolved"], json!([["project:.", "nesbot/carbon"]]));
    let guzzle = edge(&extraction, "project:.", "package:guzzlehttp%2Fguzzle").unwrap();
    assert_eq!(guzzle["data"], json!({"indirect": true}));
}

#[test]
fn a_package_required_by_its_own_name_and_one_it_provides_draws_both() {
    let fixture = fixture("storefront/v2");
    let manifest = fixture.path().join("packages/catalog/composer.json");
    let text = fs::read_to_string(&manifest).unwrap();
    fs::write(
        &manifest,
        text.replace(
            "\"acme/support\": \"@dev\",",
            "\"acme/support\": \"@dev\",\n        \"monolog/monolog\": \"^3.8\",",
        ),
    )
    .unwrap();
    let extraction = extract_at(fixture.path(), json!({}));
    let to_monolog: Vec<&Value> = extraction["relationships"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|relationship| relationship["from"] == "project:packages%2Fcatalog" && relationship["to"] == "package:monolog%2Fmonolog")
        .collect();
    let constraints: Vec<(&Value, &Value)> = to_monolog
        .iter()
        .map(|relationship| (&relationship["data"]["version"], &relationship["data"]["name"]))
        .collect();
    assert_eq!(
        constraints,
        [
            (&json!("^3.8"), &Value::Null),
            (&json!("^1.0 || ^2.0 || ^3.0"), &json!("psr/log-implementation"))
        ]
    );
}

#[test]
fn a_provider_counts_only_at_a_version_the_constraint_accepts() {
    let fixture = fixture("storefront/v2");
    let manifest = fixture.path().join("packages/catalog/composer.json");
    let text = fs::read_to_string(&manifest).unwrap();
    fs::write(&manifest, text.replace("^1.0 || ^2.0 || ^3.0", "^1.0")).unwrap();
    let extraction = extract_at(fixture.path(), json!({}));
    // Monolog provides psr/log-implementation 3.0.0, which ^1.0 doesn't accept: the lockfile locks nothing that does.
    assert!(edge(&extraction, "project:packages%2Fcatalog", "package:monolog%2Fmonolog").is_none());
    assert_eq!(
        extraction["metadata"]["unresolved"],
        json!([["project:packages%2Fcatalog", "psr/log-implementation"]])
    );
}

#[test]
fn lockfiles_that_pin_a_branch_at_different_commits_keep_both() {
    let fixture = fixture("storefront/v2");
    let lockfile = |reference: &str| json!({"packages": [{"name": "acme/sdk", "version": "dev-main", "source": {"type": "git", "url": "https://example.com/sdk.git", "reference": reference}}], "packages-dev": []});
    for (directory, reference) in [("tools/a", "0a1b2c"), ("tools/b", "9f8e7d")] {
        let root = fixture.path().join(directory);
        fs::create_dir_all(&root).unwrap();
        fs::write(
            root.join("composer.json"),
            r#"{"name": "acme/tool", "require": {"acme/sdk": "dev-main"}}"#.replace("tool", directory.rsplit('/').next().unwrap()),
        )
        .unwrap();
        fs::write(root.join("composer.lock"), lockfile(reference).to_string()).unwrap();
    }
    let extraction = extract_at(fixture.path(), json!({}));
    assert_eq!(entity(&extraction, "package:acme%2Fsdk@tools%2Fa")["data"]["reference"], "0a1b2c");
    assert_eq!(entity(&extraction, "package:acme%2Fsdk@tools%2Fb")["data"]["reference"], "9f8e7d");
    assert!(edge(&extraction, "project:tools%2Fb", "package:acme%2Fsdk@tools%2Fb").is_some());
}

#[test]
fn a_package_s_id_holds_when_another_lockfile_pins_it_differently() {
    let fixture = fixture("storefront/v2");
    let tool = |version: &str| {
        let root = fixture.path().join("tools/lint");
        fs::create_dir_all(&root).unwrap();
        fs::write(
            root.join("composer.json"),
            r#"{"name": "acme/lint", "require": {"psr/log": "^3.0"}}"#,
        )
        .unwrap();
        let lockfile = json!({"packages": [{"name": "psr/log", "version": version, "source": {"type": "git", "url": "https://github.com/php-fig/log.git", "reference": version}}], "packages-dev": []});
        fs::write(root.join("composer.lock"), lockfile.to_string()).unwrap();
        extract_at(fixture.path(), json!({}))
    };
    // The tool pins psr/log as the root does, then moves it: only the tool's package changes, and neither ID moves.
    let (agreeing, diverging) = (tool("3.0.2"), tool("3.0.3"));
    for extraction in [&agreeing, &diverging] {
        assert_eq!(entity(extraction, "package:psr%2Flog@.")["data"]["version"], "3.0.2");
    }
    assert_eq!(entity(&agreeing, "package:psr%2Flog@tools%2Flint")["data"]["version"], "3.0.2");
    assert_eq!(entity(&diverging, "package:psr%2Flog@tools%2Flint")["data"]["version"], "3.0.3");
}

#[test]
fn path_repositories_match_character_classes_without_a_lockfile() {
    let fixture = fixture("storefront/v2");
    fs::remove_file(fixture.path().join("composer.lock")).unwrap();
    let manifest = fixture.path().join("composer.json");
    let text = fs::read_to_string(&manifest).unwrap();
    fs::write(&manifest, text.replace("\"packages/*\"", "\"packages/[bc]*\"")).unwrap();
    let extraction = extract_at(fixture.path(), json!({}));
    assert!(edge(&extraction, "project:.", "project:packages%2Fbilling").is_some());
    assert!(edge(&extraction, "project:.", "project:packages%2Fcatalog").is_some());
    // support is outside the class, so the name stays a package.
    assert!(edge(&extraction, "project:packages%2Fbilling", "package:acme%2Fsupport").is_some());
}

#[test]
fn root_and_exclude_choose_the_projects() {
    let fixture = fixture("storefront/v2");
    let only = extract_at(fixture.path(), json!({"root": "packages"}));
    assert_eq!(ids(&only, "project").len(), 4);
    assert!(entity(&only, "project:billing")["data"].get("lockfile").is_none());
    let excluded = extract_at(fixture.path(), json!({"exclude": ["packages/search/**"]}));
    assert!(!ids(&excluded, "project").contains(&"project:packages%2Fsearch".to_owned()));
}

#[test]
fn a_revision_without_composer_json_is_absent() {
    let empty = tempfile::tempdir().unwrap();
    fs::write(empty.path().join("README.md"), "nothing here\n").unwrap();
    let extraction = extract_at(empty.path(), json!({}));
    assert_eq!(extraction["presence"], "absent");
    assert_eq!(extraction["missingInputs"], json!(["**/composer.json"]));
}
