//! `go-public-api` and `go-dependencies` proposals. A root `go.mod` gets the extractor's one proposal, which reads the
//! root module. Otherwise there is no module at the root, so each module below it is proposed on its own, with
//! `inputs.module` set to its directory.
//!
//! For `go-public-api`, a root module that is a server or a CLI often keeps the API people import in a module below it (`api/`, `sdk/`), so
//! beside the root, the modules below it that look published are proposed too: those the root `go.mod` requires or
//! replaces, or that have their own version tags (`<directory>/vX.Y.Z`). Tools' modules that nothing requires and that
//! have no tags aren't. When the root module is a program (a `main` package at the root, or no packages but `main`
//! ones, such as `cmd/` commands, and internal ones), those libraries come before it.
//!
//! Every `go-public-api` proposal is what [`public_api`] selects: a module none of whose packages other modules can
//! import (an application of only commands and internal packages) isn't proposed, as its public API would always be
//! empty; a program's proposal reads only its client packages ([`clients`]), naming them in `inputs.patterns`, and a
//! program without any isn't proposed; a library's reads the whole module.

use serde_json::{Value, json};
use std::path::Path;

use super::{candidate, slug};
use modfile::{Requirements, module_path, tagged};
use packages::Packages;

mod clients;
mod doc;
pub(super) mod flows;
mod header;
mod modfile;
mod packages;

pub(super) const EXTRACTOR: &str = "go-public-api";

/// The extractors that read one Go module, named by `inputs.module`.
pub(super) const EXTRACTORS: [&str; 2] = [EXTRACTOR, "go-dependencies"];

/// The proposals for the detected `go.mod` files `matched` (pattern, file) of the project at `root`, whose `files`
/// hold its Go sources; `tags` lists the repository's tags, read only when the root has a `go.mod`.
/// `None` for another extractor, or when the root has a `go.mod` (for `go-public-api`, and no module below it looks
/// published, and [`public_api`] selects the whole root module), which leaves the extractor's own proposal.
pub(super) fn candidates(
    root: &Path,
    descriptor: &Value,
    matched: &[(&str, &String)],
    files: &[String],
    authored: &[&Value],
    tags: impl Tags,
) -> Option<Vec<Value>> {
    let extractor = *EXTRACTORS.iter().find(|id| descriptor["id"] == **id)?;
    let nested: Vec<(&str, &String, &str)> = matched
        .iter()
        .filter_map(|(pattern, file)| Some((*pattern, *file, file.strip_suffix("/go.mod")?)))
        .collect();
    let rooted = matched.iter().any(|(_, file)| file.as_str() == "go.mod");
    let project = crate::project::directory(root);
    let modules: Vec<&str> = nested.iter().map(|(_, _, module)| *module).collect();
    let packages = |module: &str| Packages::read(&project, files, module, &modules);
    let select = |module: &str| {
        public_api(
            extractor,
            module,
            || packages(module),
            |read| clients::clients(read, module, &clients::Context::read(&project, files, module, &modules)),
        )
    };
    let root_selection = (rooted && extractor == EXTRACTOR).then(|| select(""));
    let proposed: Vec<(&str, &String, &str, Selection)> = if rooted {
        if extractor != EXTRACTOR {
            return None;
        }
        let required = Requirements::read(&std::fs::read_to_string(project.join("go.mod")).ok()?);
        let tags = tags.list(root);
        let published: Vec<_> = nested
            .iter()
            .copied()
            .filter(|(_, file, module)| {
                let path = std::fs::read_to_string(project.join(file)).ok().and_then(|text| module_path(&text));
                required.includes(path.as_deref(), module) || tagged(&tags, &crate::project::path(module), path.as_deref())
            })
            .map(|(pattern, file, module)| (pattern, file, module, select(module)))
            .filter(|(.., selection)| *selection != Selection::Nothing)
            .collect();
        if published.is_empty() && root_selection == Some(Selection::Whole) {
            return None;
        }
        published
    } else {
        nested
            .iter()
            .map(|(pattern, file, module)| (*pattern, *file, *module, select(module)))
            .filter(|(.., selection)| *selection != Selection::Nothing)
            .collect()
    };
    let mut seen = std::collections::BTreeSet::new();
    let mut proposals: Vec<Value> = proposed
        .iter()
        .map(|(pattern, file, module, selection)| {
            let name = module.rsplit('/').next().unwrap_or(module);
            // The directory's name, else its path, else its path numbered: never an ID already given.
            let id = [slug(name), slug(module)]
                .into_iter()
                .chain((2..).map(|number| format!("{}-{number}", slug(module))))
                .map(|suffix| format!("{extractor}-{suffix}"))
                .find(|id| seen.insert(id.clone()))
                .unwrap_or_default();
            let mut definition = descriptor["template"].clone();
            definition["id"] = json!(id);
            let title = descriptor["title"].as_str().unwrap_or(extractor);
            definition["title"] = json!(match selection.packages() {
                Some(packages) => format!("{title}: {module} ({})", packages.join(", ")),
                None => format!("{title}: {module}"),
            });
            definition["inputs"]["module"] = json!(module);
            selection.narrow(&mut definition);
            let adopted = authored
                .iter()
                .find(|item| item["id"] == id.as_str() || (item["extractor"] == extractor && self::module(&item["inputs"]) == *module))
                .and_then(|item| item["id"].as_str());
            let basis = json!({"pattern": pattern, "count": 1, "examples": [file], "file": file, "project": module});
            candidate(descriptor, &id, basis, adopted, definition)
        })
        .collect();
    if rooted {
        let adopted = authored
            .iter()
            .find(|item| item["id"] == EXTRACTOR || (item["extractor"] == EXTRACTOR && self::module(&item["inputs"]) == "."))
            .and_then(|item| item["id"].as_str());
        let basis = json!({"pattern": "go.mod", "count": 1, "examples": ["go.mod"], "file": "go.mod", "project": ""});
        let mut definition = descriptor["template"].clone();
        let selection = root_selection.unwrap_or(Selection::Whole);
        if let Some(packages) = selection.packages() {
            let title = descriptor["title"].as_str().unwrap_or(EXTRACTOR);
            definition["title"] = json!(format!("{title}: {}", packages.join(", ")));
        }
        selection.narrow(&mut definition);
        let main = candidate(descriptor, EXTRACTOR, basis, adopted, definition);
        if selection != Selection::Nothing {
            // A program's own proposal (one of its client packages) comes after the libraries below it.
            let index = if matches!(selection, Selection::Packages(_)) {
                proposals.len()
            } else {
                0
            };
            proposals.insert(index, main);
        }
    }
    Some(proposals)
}

/// What a module's proposal reads ([`public_api`]).
#[derive(Clone, Debug, PartialEq, Eq)]
enum Selection {
    /// Nothing: the module isn't proposed.
    Nothing,
    /// Every package of the module (`./...`, the template's default).
    Whole,
    /// Only these packages, directories within the module (`""` for its own).
    Packages(Vec<String>),
}

impl Selection {
    /// The packages it reads, when only some.
    fn packages(&self) -> Option<&[String]> {
        match self {
            Selection::Packages(packages) => Some(packages),
            _ => None,
        }
    }

    /// Sets `definition`'s `inputs.patterns` to the packages it reads, when only some: `./api`, or `.` for the module's
    /// own package.
    fn narrow(&self, definition: &mut Value) {
        if let Some(packages) = self.packages() {
            let patterns: Vec<String> = packages
                .iter()
                .map(|package| {
                    if package.is_empty() {
                        ".".to_owned()
                    } else {
                        format!("./{package}")
                    }
                })
                .collect();
            definition["inputs"]["patterns"] = json!(patterns);
        }
    }
}

/// The candidate rule for `go-public-api`: what the proposal for the module in `module` reads, given its `packages`.
/// The extractor reads only packages other modules can import, leaving out commands and internal packages, so a module
/// of nothing else is never proposed: its API would always be empty. A program ([`Packages::program`]: its own
/// package is `main`, as an application's is) reads only its client packages, which `clients` finds among its
/// importable ones, as an application's other packages are its own machinery; one without any isn't proposed. A
/// library reads the whole module. `go-dependencies` reads a module's whole build, whatever its packages, so every
/// module is proposed whole for it, and its packages are never read.
fn public_api(
    extractor: &str,
    module: &str,
    packages: impl FnOnce() -> Packages,
    clients: impl FnOnce(&Packages) -> Vec<String>,
) -> Selection {
    if extractor != EXTRACTOR {
        return Selection::Whole;
    }
    let packages = packages();
    if !packages.importable() {
        return Selection::Nothing;
    }
    if !packages.program(module) {
        return Selection::Whole;
    }
    match clients(&packages) {
        found if found.is_empty() => Selection::Nothing,
        found => Selection::Packages(found),
    }
}

/// What a Go module extractor's own proposal reads, when [`candidates`] leaves it to explore's general one: with a
/// `go.mod` at the root, that one file, as the proposal names no `inputs.module`. The modules below the root are
/// none of its basis; those that look published are proposed on their own.
pub(super) fn root_only<'a>(extractor: &str, matched: &[(&'a str, &'a String)]) -> Vec<(&'a str, &'a String)> {
    let rooted = EXTRACTORS.contains(&extractor) && matched.iter().any(|(_, file)| file.as_str() == "go.mod");
    matched
        .iter()
        .copied()
        .filter(|(_, file)| !rooted || file.as_str() == "go.mod")
        .collect()
}

/// The repository's tags, which [`candidates`] reads only when it needs them.
pub(super) trait Tags {
    fn list(self, root: &Path) -> Vec<String>;
}

impl Tags for &crate::runtime::Runner {
    /// Git's list. Tags only add proposals, so when Git can't list them (a shallow clone's missing objects, say)
    /// there are none, and the modules the root `go.mod` names are still proposed.
    fn list(self, root: &Path) -> Vec<String> {
        match self.git(root, &["tag", "--list"], None, 64 * 1024 * 1024) {
            Ok(listed) => String::from_utf8_lossy(&listed).lines().map(str::to_owned).collect(),
            Err(_) => Vec::new(),
        }
    }
}

impl Tags for Vec<String> {
    fn list(self, _: &Path) -> Vec<String> {
        self
    }
}

/// The module directory a definition with `inputs` reads, spelled as the extractor resolves it (`services/./api/` is
/// `services/api`), and `.` for the root; an invalid `module` stays as written, matching only itself.
pub(super) fn module(inputs: &Value) -> String {
    let Some(module) = inputs.get("module").and_then(Value::as_str) else {
        return ".".into();
    };
    match projections_extractor_sdk::repository_path(module) {
        Ok(module) if module.is_empty() => ".".into(),
        Ok(module) => module,
        Err(_) => module.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn descriptor() -> Value {
        crate::extractors::catalog()["extractors"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["id"] == EXTRACTOR)
            .unwrap()
            .clone()
    }

    /// A project of `files` (path, text) in a temporary directory, with the paths it lists.
    fn project(files: &[(&str, &str)]) -> (tempfile::TempDir, Vec<String>) {
        let root = tempfile::tempdir().unwrap();
        for (path, text) in files {
            let path = root.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        (root, files.iter().map(|(path, _)| (*path).to_owned()).collect())
    }

    fn detected(files: &[String]) -> Vec<(&str, &String)> {
        files
            .iter()
            .filter(|file| file.rsplit('/').next() == Some("go.mod"))
            .map(|file| ("**/go.mod", file))
            .collect()
    }

    fn ids(found: &[Value]) -> Vec<&str> {
        found.iter().map(|candidate| candidate["id"].as_str().unwrap()).collect()
    }

    #[test]
    fn modules_below_the_root_are_each_proposed_with_their_directory() {
        // A polyglot repository with its Go module under samples/.
        let (root, files) = project(&[
            ("samples/golang-api/go.mod", "module example.com/samples\n"),
            ("samples/golang-api/api.go", "package api\n"),
            ("services/api/go.mod", "module example.com/api\n"),
            ("services/api/server.go", "package api\n"),
            ("tools/api/go.mod", "module example.com/tools\n"),
            ("tools/api/api.go", "package api\n"),
        ]);
        let matched = detected(&files);
        let found = candidates(root.path(), &descriptor(), &matched, &files, &[], Vec::new()).unwrap();
        assert_eq!(
            ids(&found),
            ["go-public-api-golang-api", "go-public-api-api", "go-public-api-tools-api"]
        );
        let first = &found[0];
        assert_eq!(first["definition"]["inputs"], json!({"module": "samples/golang-api"}));
        assert_eq!(first["definition"]["id"], "go-public-api-golang-api");
        assert_eq!(first["definition"]["title"], "Go public API: samples/golang-api");
        // The template's grants and timeout carry over.
        assert_eq!(first["definition"]["execution"], descriptor()["template"]["execution"]);
        assert_eq!(first["basis"]["file"], "samples/golang-api/go.mod");
        assert_eq!(first["basis"]["project"], "samples/golang-api");
        assert!(first["adopted"].is_null());
        // A definition reading the same module, however it spells it, adopts it.
        let mine = json!({"id": "mine", "extractor": EXTRACTOR, "inputs": {"module": "./services/./api//"}});
        let found = candidates(root.path(), &descriptor(), &matched, &files, &[&mine], Vec::new()).unwrap();
        assert_eq!(found[1]["adopted"], "mine");
        assert!(found[0]["adopted"].is_null());
    }

    #[test]
    fn a_root_module_keeps_the_extractors_own_proposal_beside_unpublished_modules() {
        // A tools module nothing requires, with no tags of its own (another module's don't count).
        let (root, files) = project(&[
            (
                "go.mod",
                "module example.com/server\n\nrequire (\n\tgolang.org/x/tools v0.1.0 // indirect\n)\n",
            ),
            ("server.go", "package server\n"),
            ("cmd/server/main.go", "package main\n"),
            ("tools/go.mod", "module example.com/server/tools\n"),
        ]);
        let matched = detected(&files);
        let tags = vec!["v1.0.0".to_owned(), "tool/v1.0.0".to_owned(), "tools/v1".to_owned()];
        assert!(candidates(root.path(), &descriptor(), &matched, &files, &[], tags).is_none());
        let other = json!({"id": "rust-public-api"});
        assert!(candidates(root.path(), &other, &matched[1..], &files, &[], Vec::new()).is_none());
    }

    #[test]
    fn published_modules_below_a_program_come_before_it() {
        let (root, files) = project(&[
            (
                "go.mod",
                "module example.com/server\n\ngo 1.24\n\nrequire (\n\texample.com/server/api v1.2.0\n\tgolang.org/x/sync v0.1.0\n)\n\nreplace example.com/server/sdk => ./sdk\n",
            ),
            ("main.go", "package main\n"),
            ("cmd/server/server.go", "package server\n"),
            ("types/api/api.go", "package api\n"),
            ("internal/store/store.go", "package store\n"),
            ("api/go.mod", "module example.com/server/api\n"),
            ("api/types.go", "package api\n"),
            ("client/go.mod", "module \"example.com/client\"\n"),
            ("client/client.go", "package client\n"),
            ("sdk/go.mod", "module example.com/sdk\n"),
            ("sdk/sdk.go", "package sdk\n"),
            ("hack/tools/go.mod", "module example.com/server/hack/tools\n"),
        ]);
        let matched = detected(&files);
        // Required, tagged, replaced; the tools module is left out.
        let tags = vec!["client/v0.3.1-rc.1".to_owned(), "hack/tools/vnext".to_owned()];
        let found = candidates(root.path(), &descriptor(), &matched, &files, &[], tags).unwrap();
        assert_eq!(
            ids(&found),
            ["go-public-api-api", "go-public-api-client", "go-public-api-sdk", "go-public-api"]
        );
        assert_eq!(found[1]["definition"]["inputs"], json!({"module": "client"}));
        // The root's own proposal reads the root module's client package, and counts as one project among them.
        let main = &found[3];
        assert_eq!(main["definition"]["inputs"], json!({"patterns": ["./types/api"]}));
        assert_eq!(main["definition"]["title"], "Go public API: types/api");
        assert_eq!(main["definition"]["execution"], descriptor()["template"]["execution"]);
        assert_eq!(main["basis"]["file"], "go.mod");
        assert_eq!(main["basis"]["project"], "");
        assert!(main["adopted"].is_null());
        let mine = json!({"id": "mine", "extractor": EXTRACTOR, "inputs": {"module": "./"}});
        let found = candidates(root.path(), &descriptor(), &matched, &files, &[&mine], Vec::new()).unwrap();
        assert_eq!(found.last().unwrap()["adopted"], "mine");
        // `go-dependencies` reads the root module's whole build, nested modules required by it included.
        let dependencies = json!({"id": "go-dependencies"});
        assert!(candidates(root.path(), &dependencies, &matched, &files, &[], Vec::new()).is_none());
    }

    #[test]
    fn a_root_library_comes_before_the_modules_below_it() {
        let (root, files) = project(&[
            ("go.mod", "module example.com/lib\n\nreplace example.com/lib/otel => ./otel\n"),
            ("lib.go", "package lib\n"),
            // A generator the build ignores doesn't make the root a program.
            ("gen.go", "//go:build ignore\n\npackage main\n"),
            ("otel/go.mod", "module example.com/lib/otel\n"),
            ("otel/otel.go", "package otel\n"),
        ]);
        let matched = detected(&files);
        let found = candidates(root.path(), &descriptor(), &matched, &files, &[], Vec::new()).unwrap();
        assert_eq!(ids(&found), ["go-public-api", "go-public-api-otel"]);
    }

    #[test]
    fn go_public_api_is_proposed_only_for_modules_others_can_import_from() {
        // An application of commands and internal packages, with a published module of the same kind below it.
        let (root, files) = project(&[
            ("go.mod", "module example.com/app\n\nreplace example.com/app/plugin => ./plugin\n"),
            ("main.go", "package main\n"),
            ("cmd/worker/main.go", "package main\n"),
            ("internal/server/server.go", "package server\n"),
            ("plugin/go.mod", "module example.com/app/plugin\n"),
            ("plugin/internal/hooks/hooks.go", "package hooks\n"),
        ]);
        let matched = detected(&files);
        assert_eq!(
            candidates(root.path(), &descriptor(), &matched, &files, &[], Vec::new()),
            Some(Vec::new())
        );
        // Its dependencies are still proposed: explore's own proposal reads the root module.
        let dependencies = json!({"id": "go-dependencies"});
        assert!(candidates(root.path(), &dependencies, &matched, &files, &[], Vec::new()).is_none());

        // With a client package of its own, the application is proposed for it alone; the plugin still isn't.
        let (root, files) = project(&[
            ("go.mod", "module example.com/app\n\nreplace example.com/app/plugin => ./plugin\n"),
            ("main.go", "package main\n"),
            ("api/client.go", "package api\n"),
            ("plugin/go.mod", "module example.com/app/plugin\n"),
            ("plugin/main.go", "package main\n"),
        ]);
        let matched = detected(&files);
        let found = candidates(root.path(), &descriptor(), &matched, &files, &[], Vec::new()).unwrap();
        assert_eq!(ids(&found), ["go-public-api"]);
        assert_eq!(found[0]["definition"]["inputs"]["patterns"], json!(["./api"]));

        // Without a root module, each module below is proposed only when it has an importable package.
        let (root, files) = project(&[
            ("services/api/go.mod", "module example.com/api\n"),
            ("services/api/main.go", "package main\n"),
            ("services/api/internal/routes/routes.go", "package routes\n"),
            ("libs/money/go.mod", "module example.com/money\n"),
            ("libs/money/money.go", "package money\n"),
            ("libs/money/testdata/fixture.go", "package fixture\n"),
        ]);
        let matched = detected(&files);
        let found = candidates(root.path(), &descriptor(), &matched, &files, &[], Vec::new()).unwrap();
        assert_eq!(ids(&found), ["go-public-api-money"]);
        let dependencies = json!({"id": "go-dependencies", "template": {}});
        let found = candidates(root.path(), &dependencies, &matched, &files, &[], Vec::new()).unwrap();
        assert_eq!(found.len(), 2);
    }

    #[test]
    fn an_application_is_proposed_for_its_client_packages_alone() {
        // Shaped like a model server: a command at the root, a documented client package with examples, and many
        // importable packages of its own machinery that change on most pull requests.
        let (root, files) = project(&[
            ("go.mod", "module example.com/llmserver\n\ngo 1.24\n"),
            (
                "main.go",
                "package main\n\nimport \"example.com/llmserver/cmd\"\n\nfunc main() { cmd.Execute() }\n",
            ),
            ("cmd/cmd.go", "package cmd\n"),
            (
                "api/client.go",
                "// Package api implements the client-side API for code wishing to interact with the server.\npackage api\n",
            ),
            ("api/types.go", "package api\n"),
            ("api/examples/chat/main.go", "package main\n"),
            ("server/routes.go", "package server\n"),
            ("llm/server.go", "package llm\n"),
            ("runner/model/llama/model.go", "package llama\n"),
            ("runner/batch/batch.go", "package batch\n"),
            ("types/model/name.go", "package model\n"),
            ("envconfig/config.go", "package envconfig\n"),
            ("app/server/server.go", "package server\n"),
            ("internal/store/store.go", "package store\n"),
        ]);
        let matched = detected(&files);
        let found = candidates(root.path(), &descriptor(), &matched, &files, &[], Vec::new()).unwrap();
        assert_eq!(ids(&found), ["go-public-api"]);
        let definition = &found[0]["definition"];
        assert_eq!(definition["inputs"]["patterns"], json!(["./api"]));
        assert_eq!(definition["title"], "Go public API: api");
        assert_eq!(found[0]["basis"]["file"], "go.mod");
        // Its relevance hints follow: the client package's sources and the module file, not every Go file.
        let mut proposed = found;
        super::super::hints::hint(&mut proposed);
        assert_eq!(proposed[0]["definition"]["relevance"], json!(["api/*.go", "go.mod"]));
        // An application whose importable packages are none of them a client isn't proposed.
        let (root, files) = project(&[
            ("go.mod", "module example.com/tool\n"),
            ("main.go", "package main\n"),
            ("render/render.go", "package render\n"),
        ]);
        let matched = detected(&files);
        assert_eq!(
            candidates(root.path(), &descriptor(), &matched, &files, &[], Vec::new()),
            Some(Vec::new())
        );
    }
}
