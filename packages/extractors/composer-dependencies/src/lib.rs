//! The packages a repository's Composer projects need: every `composer.json` (a monorepo's packages too) and the
//! `composer.lock` beside it, read from the revision's files, with no PHP, no Composer and no network.

mod constraint;
mod data;
mod graph;
mod identity;
mod lockfile;
mod manifest;
mod paths;
mod resolve;

use anyhow::{Context as _, Result};
use lockfile::{LOCKFILE, Lockfile};
use manifest::Manifest;
use paths::{MANIFEST, ignored, join};
use projections_extractor_sdk::{Context, Descriptor, Trust, basename, extraction, globs, input, repository_path};
use resolve::Lock;
use serde_json::{Value, json};

pub const ID: &str = "composer-dependencies";

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: "Composer dependencies",
        description: "The packages each composer.json requires and its composer.lock locks, with a monorepo's own packages linked through path repositories and replace",
        schema: "graph/v0",
        renderer: "dependencies",
        trust: Trust::None,
        access: projections_extractor_sdk::Access::Files,
        determinism: projections_extractor_sdk::Determinism::Pure,
        inputs: json!({
            "root": "Repository-relative directory whose composer.json files (its own and those below it) are the projects; default \".\"",
            "exclude": "Globs, relative to root, of composer.json files that aren't projects, besides those under vendor, node_modules and test fixture directories"
        }),
        template_inputs: None,
        template_execution: None,
        detects: &["composer.json", "**/composer.json"],
    }
}

pub fn requires_trust(_inputs: &Value) -> bool {
    false
}

/// The files whose changes may change what it shows, given `inputs`: its default relevance hints, globs relative to the
/// project ([`projections_extractor_sdk::relevance`]). Soft: they never limit what it reads.
pub fn relevance(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::*;

    under_input(inputs, "root", &["**/composer.json", "**/composer.lock"])
}

const LIMITATIONS: [&str; 4] = [
    "Every composer.json is a project, outside vendor, node_modules and test fixture directories. Each is resolved with the composer.lock beside it, else with the lockfile of a project that installs it from a path repository; without either, its requirements are constraints with no versions and no packages of their own.",
    "A required name is the repository's own project when a lockfile installs it from a path repository, when some project's path repository installs from a project of that name, or when some project replaces it. Composer reads repositories from the root package only; any project's path repositories count here.",
    "Platform requirements (php, ext-*, lib-*, composer-plugin-api) aren't packages: a project's are its php, platform and platformDev data, and a locked package's aren't drawn.",
    "Only the files are read: neither repositories other than path ones (VCS, Satis, private Packagist) nor Composer's resolution is consulted, so a project without a lockfile shows what it requires, not what Composer would install.",
];

/// A manifest a project's root `composer.json` doesn't let Composer install into: its `config.vendor-dir`.
fn in_vendor_dir(root: Option<&Manifest>, relative: &str) -> bool {
    root.and_then(|root| root.vendor_dir.as_deref())
        .and_then(|vendor| join("", vendor))
        .is_some_and(|vendor| !vendor.is_empty() && relative.starts_with(&format!("{vendor}/")))
}

pub fn collect(cx: &Context) -> Result<Value> {
    let (files, definition) = (cx.files()?, cx.definition());
    let root = repository_path(input(definition, "root", Some("."))?)?;
    let base = if root.is_empty() { String::new() } else { format!("{root}/") };
    let exclude = globs(definition["inputs"].get("exclude"), "inputs.exclude")?;
    let candidates: Vec<(String, String)> = files
        .iter()
        .filter(|file| basename(file) == MANIFEST)
        .filter_map(|file| Some((file.clone(), file.strip_prefix(&base)?.to_owned())))
        .filter(|(_, relative)| !ignored(relative) && !exclude.iter().any(|glob| glob.is_match(relative)))
        .collect();
    // A revision without a composer.json (before the project was added) has no packages.
    let anchor = format!("{base}**/{MANIFEST}");
    let found: Vec<String> = candidates.iter().map(|(file, _)| file.clone()).collect();
    if !cx.subject_matches(&anchor, &found)? {
        return Ok(extraction("graph/v0", vec![], vec![], None));
    }

    let mut projects = vec![];
    let mut skipped = vec![];
    for (file, relative) in &candidates {
        let directory = relative.strip_suffix(MANIFEST).unwrap_or_default().trim_end_matches('/');
        match Manifest::parse(file, directory, &cx.read_source(file)?) {
            Ok(manifest) => projects.push(manifest),
            // One unreadable manifest (a template's, with placeholders) doesn't hide the rest.
            Err(error) => skipped.push(json!({"path": file, "reason": format!("{error:#}")})),
        }
    }
    let root_manifest = projects.iter().position(|project| project.directory.is_empty());
    let vendored: Vec<bool> = projects
        .iter()
        .map(|project| in_vendor_dir(root_manifest.map(|index| &projects[index]), &format!("{}/", project.directory)))
        .collect();
    let mut kept = vendored.iter();
    projects.retain(|_| !kept.next().copied().unwrap_or_default());
    projects.sort_by(|a, b| a.directory.cmp(&b.directory));

    let mut locks = vec![];
    for (index, project) in projects.iter().enumerate() {
        let path = format!("{}{LOCKFILE}", project.path.strip_suffix(MANIFEST).unwrap_or_default());
        if files.binary_search(&path).is_ok() {
            let lockfile = Lockfile::parse(&path, &cx.read_source(&path)?).with_context(|| format!("Cannot read {path}"))?;
            locks.push(Lock::new(index, lockfile, &projects));
        }
    }
    let graph = graph::graph(&projects, &locks);

    let mut limitations: Vec<String> = LIMITATIONS.iter().map(|limitation| (*limitation).to_owned()).collect();
    for (name, directories) in &graph.shared_names {
        limitations.push(format!(
            "Several composer.json files name {name} ({}): it means the first.",
            directories.join(", ")
        ));
    }
    if !skipped.is_empty() {
        cx.diagnose(&format!(
            "{} composer.json files couldn't be read; they are listed in metadata.skipped",
            skipped.len()
        ));
    }
    let mut metadata = json!({
        "lockfiles": locks.iter().map(|lock| &lock.lockfile.path).collect::<Vec<_>>(),
        "unresolved": graph.unresolved,
        "limitations": limitations,
    });
    if !skipped.is_empty() {
        metadata["skipped"] = json!(skipped);
    }
    Ok(extraction("graph/v0", graph.entities, graph.relationships, Some(metadata)))
}
