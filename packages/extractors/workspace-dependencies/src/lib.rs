//! Node workspace package graph with declared ranges and lockfile resolutions,
//! read the way npm, pnpm, Yarn and Bun read them.

mod declarations;
mod installed;
mod lockfile;
mod manager;
mod patterns;
mod workspace;

use anyhow::{Context as _, Result};
use lockfile::Lockfile;
pub use manager::Manager;
use projections_extractor_sdk::{Context, Descriptor, Trust, extraction, input, repository_path, without_bom};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use workspace::{Package, Workspace};

pub const ID: &str = "workspace-dependencies";

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: "Workspace dependencies",
        description: "Node workspace packages, declared dependency ranges and lockfile resolutions for npm, pnpm, Yarn and Bun",
        schema: "graph/v0",
        renderer: "dependencies",
        trust: Trust::None,
        access: projections_extractor_sdk::Access::Files,
        determinism: projections_extractor_sdk::Determinism::Pure,
        inputs: json!({"root":"Repository-relative workspace root; default \".\"","packageManager":"npm, pnpm, yarn or bun; default from package.json packageManager or the lockfile present"}),
        template_inputs: None,
        template_execution: None,
        detects: &["package.json"],
    }
}

pub fn requires_trust(_inputs: &Value) -> bool {
    false
}

/// The files whose changes may change what it shows, given `inputs`: its default relevance hints, globs relative to the
/// project ([`projections_extractor_sdk::relevance`]). Soft: they never limit what it reads.
pub fn relevance(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::*;

    under_input(
        inputs,
        "root",
        &[
            "**/package.json",
            "package-lock.json",
            "npm-shrinkwrap.json",
            "pnpm-lock.yaml",
            "pnpm-workspace.yaml",
            "yarn.lock",
            ".yarnrc.yml",
            "bun.lock",
            "bun.lockb",
        ],
    )
}

/// External packages, relationships and unresolved dependencies, as the graph
/// is assembled.
#[derive(Default)]
struct Graph {
    external: BTreeMap<String, Value>,
    relationships: Vec<Value>,
    unresolved: Vec<Value>,
}

/// Why the lockfile `definition` reads can't be read because of its version
/// (a newer `bun.lock` than this extractor reads, say), as extracting would fail
/// with it, for `projections doctor` and `projections explore` to say before it
/// runs. `read` reads a file relative to the project, `None` when it is absent.
/// `None` when the lockfile is read, or the workspace fails for another reason
/// (extracting says why).
pub fn unsupported_lockfile(definition: &Value, read: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    let requested = definition["inputs"]["root"].as_str().unwrap_or(".");
    let prefix = repository_path(requested).ok()?;
    let base = if prefix.is_empty() { String::new() } else { format!("{prefix}/") };
    let manifest = projections_extractor_sdk::parse_json(without_bom(&read(&format!("{base}package.json"))?)).ok()?;
    let texts: BTreeMap<&str, String> = manager::LOCKFILES
        .into_iter()
        .filter_map(|name| Some((name, read(&format!("{base}{name}"))?)))
        .collect();
    let lockfiles: Vec<&str> = texts.keys().copied().collect();
    let read_text = |name: &str| -> Result<Option<String>> {
        Ok(match texts.get(name) {
            Some(text) => Some(text.clone()),
            None => read(&format!("{base}{name}")),
        })
    };
    let manager = manager::detect(definition, &manifest, &lockfiles, &read_text).ok()?;
    let name = manager.lockfile(&lockfiles)?;
    let problem = Lockfile::unsupported_version(manager, without_bom(&texts[name]))?;
    Some(format!("Cannot read {base}{name}: {problem}"))
}

pub fn collect(cx: &Context) -> Result<Value> {
    let (files, definition) = (cx.files()?, cx.definition());
    let requested = input(definition, "root", Some("."))?;
    let prefix = repository_path(requested)?;
    let base = if prefix.is_empty() { String::new() } else { format!("{prefix}/") };
    let present: BTreeSet<&str> = files.iter().map(String::as_str).collect();
    let root_file = format!("{base}package.json");
    // A revision without the workspace (before it was added) has no packages.
    if !cx.subject_exists(&root_file)? {
        return Ok(extraction("graph/v0", vec![], vec![], None));
    }
    let root = Package::read(cx, String::new(), root_file)?;
    let read_text = |name: &str| -> Result<Option<String>> {
        let file = format!("{base}{name}");
        if present.contains(file.as_str()) {
            // Lockfiles and pnpm-workspace.yaml read as their package managers read them: a byte order mark is ignored.
            Ok(Some(without_bom(&cx.read_source(&file)?).to_owned()))
        } else {
            Ok(None)
        }
    };
    let lockfiles: Vec<&str> = manager::LOCKFILES
        .into_iter()
        .filter(|name| present.contains(format!("{base}{name}").as_str()))
        .collect();
    let manager = manager::detect(definition, &root.manifest, &lockfiles, &read_text)?;
    let lockfile_name = manager.lockfile(&lockfiles);
    let selection = workspace::selection(manager, &root.manifest, &read_text)?;
    let workspace = Workspace::read(cx, files, &base, manager, &selection, root)?;
    let lockfile = match lockfile_name {
        Some(name) => Some(Lockfile::parse(manager, name, &read_text(name)?.context("lockfile disappeared")?)?),
        None => None,
    };
    let lockfile_path = lockfile_name.map(|n| format!("{base}{n}"));

    let mut entities = workspace.entities();
    let mut graph = Graph::default();
    let declarations = declarations::declare(&workspace, manager, lockfile.as_ref(), &mut graph.unresolved)?;
    let installed: &[lockfile::Installed] = lockfile.as_ref().map_or(&[], |l| &l.packages);
    let reached = installed::reached(installed, &declarations);
    let installed_ids = installed::identities(installed, &reached, &declarations::installed_targets(&declarations));
    declarations::relate(declarations, &workspace, &installed_ids, &mut graph);
    installed::Transitive {
        installed,
        reached: &reached,
        ids: &installed_ids,
        workspace: &workspace,
        lockfile_path: lockfile_path.as_deref(),
    }
    .relate(&mut graph)?;

    entities.extend(graph.external.into_values());
    let mut relationships = graph.relationships;
    relationships.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    let mut metadata = json!({
        "packageManager":manager.name(),
        "lockfile":lockfile_path,
        "unresolved":graph.unresolved,
    });
    if let Some(lockfile) = &lockfile {
        metadata["lockfileVersion"] = json!(lockfile.version);
    }
    let mut limitations: Vec<String> = Vec::new();
    if !selection.ignored.is_empty() {
        metadata["ignoredPatterns"] = json!(selection.ignored);
        limitations.push("Yarn classic ignores negated workspace patterns, so the packages they name remain workspaces.".to_owned());
    }
    if manager == Manager::Bun && lockfile.is_none() && lockfiles.contains(&manager::BUN_BINARY) {
        limitations.push(
            "bun.lockb is Bun's binary lockfile, which isn't read, so dependencies show their declared ranges without resolved versions. Bun 1.2 and newer write the text lockfile bun.lock: run `bun install --save-text-lockfile` once to switch.".to_owned(),
        );
    }
    limitations.extend(workspace.duplicate_names());
    if !limitations.is_empty() {
        metadata["limitations"] = json!(limitations);
    }
    Ok(extraction("graph/v0", entities, relationships, Some(metadata)))
}
