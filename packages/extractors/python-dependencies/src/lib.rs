//! Python projects and the packages their lockfile resolves: `uv.lock`,
//! `poetry.lock`, `pdm.lock` or pinned requirements files, read from the
//! revision's files without Python and without installing anything.

mod graph;
mod lockfile;
mod model;
mod pyproject;
mod requirement;

use anyhow::{Result, bail};
use graph::Project;
use model::{Declaration, Lockfile};
use projections_extractor_sdk::{Context, Descriptor, Trust, extraction, glob, input, repository_path, strings};
use pyproject::Manifest;
use serde_json::{Value, json};
use std::collections::BTreeSet;

pub const ID: &str = "python-dependencies";

/// The lockfiles read, in the order a tie is reported.
const LOCKFILES: [&str; 3] = ["uv.lock", "poetry.lock", "pdm.lock"];

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: "Python dependencies",
        description: "Python projects and the packages uv.lock, poetry.lock, pdm.lock or pinned requirements files resolve for them",
        schema: "graph/v0",
        renderer: "dependencies",
        trust: Trust::None,
        access: projections_extractor_sdk::Access::Files,
        determinism: projections_extractor_sdk::Determinism::Pure,
        inputs: json!({
            "root":"Repository-relative project or workspace root; default \".\"",
            "manager":"uv, poetry, pdm or requirements; default from the lockfile present",
            "requirements":"Array of requirements files relative to the root; default requirements*.txt and requirements/*.txt"
        }),
        template_inputs: None,
        template_execution: None,
        detects: &[
            "pyproject.toml",
            "uv.lock",
            "poetry.lock",
            "pdm.lock",
            "requirements*.txt",
            "requirements/*.txt",
            "**/pyproject.toml",
            "**/uv.lock",
            "**/poetry.lock",
            "**/pdm.lock",
        ],
    }
}

pub fn requires_trust(_inputs: &Value) -> bool {
    false
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Manager {
    Uv,
    Poetry,
    Pdm,
    Requirements,
}

impl Manager {
    const ALL: [Manager; 4] = [Manager::Uv, Manager::Poetry, Manager::Pdm, Manager::Requirements];

    fn name(self) -> &'static str {
        match self {
            Manager::Uv => "uv",
            Manager::Poetry => "poetry",
            Manager::Pdm => "pdm",
            Manager::Requirements => "requirements",
        }
    }

    fn lockfile(self) -> Option<&'static str> {
        match self {
            Manager::Uv => Some("uv.lock"),
            Manager::Poetry => Some("poetry.lock"),
            Manager::Pdm => Some("pdm.lock"),
            Manager::Requirements => None,
        }
    }
}

/// The manager whose files are read: `inputs.manager`; the one lockfile
/// present; of several, the one whose `[tool.<manager>]` table the root
/// manifest has; requirements files; else, without a lockfile, the manager the
/// manifest configures, if any.
fn manager(definition: &Value, manifest: Option<&Manifest>, lockfiles: &[&str], requirements: bool) -> Result<Option<Manager>> {
    if definition["inputs"].get("manager").is_some() {
        let name = input(definition, "manager", None)?;
        return match Manager::ALL.into_iter().find(|m| m.name() == name) {
            Some(manager) => Ok(Some(manager)),
            None => bail!("inputs.manager must be uv, poetry, pdm or requirements, not {name}"),
        };
    }
    let configured = |manager: Manager| manifest.is_some_and(|m| m.document["tool"].get(manager.name()).is_some());
    let locked: Vec<Manager> = Manager::ALL
        .into_iter()
        .filter(|m| m.lockfile().is_some_and(|file| lockfiles.contains(&file)))
        .collect();
    match locked.as_slice() {
        [one] => return Ok(Some(*one)),
        [] => {}
        several => {
            let hinted: Vec<Manager> = several.iter().copied().filter(|m| configured(*m)).collect();
            if let [one] = hinted.as_slice() {
                return Ok(Some(*one));
            }
            bail!(
                "Several lockfiles ({}): set inputs.manager to the one to read",
                lockfiles.join(", ")
            );
        }
    }
    if requirements {
        return Ok(Some(Manager::Requirements));
    }
    Ok([Manager::Uv, Manager::Poetry, Manager::Pdm].into_iter().find(|m| configured(*m)))
}

pub fn collect(cx: &Context) -> Result<Value> {
    let (files, definition) = (cx.files()?, cx.definition());
    let prefix = repository_path(input(definition, "root", Some("."))?)?;
    let base = if prefix.is_empty() { String::new() } else { format!("{prefix}/") };
    let present: BTreeSet<&str> = files.iter().map(String::as_str).collect();
    let read = |file: &str| -> Result<Option<String>> {
        if present.contains(file) {
            Ok(Some(cx.read_source(file)?))
        } else {
            Ok(None)
        }
    };
    let manifest_path = format!("{base}pyproject.toml");
    let manifest = match read(&manifest_path)? {
        Some(text) => Some(Manifest {
            document: lockfile::toml(&text, &manifest_path)?,
            path: manifest_path,
        }),
        None => None,
    };
    let lockfiles: Vec<&str> = LOCKFILES
        .into_iter()
        .filter(|name| present.contains(format!("{base}{name}").as_str()))
        .collect();
    let requirement_files = requirement_files(definition, files, &base)?;
    // A revision without the project (before it was added) has no packages.
    if manifest.is_none() && lockfiles.is_empty() && requirement_files.is_empty() {
        return Ok(extraction("graph/v0", vec![], vec![], None));
    }
    let manager = manager(definition, manifest.as_ref(), &lockfiles, !requirement_files.is_empty())?;
    let mut projects = projects(cx, files, &base, manifest.as_ref())?;
    let lockfile = match manager {
        Some(Manager::Requirements) => Some(lockfile::requirements::parse(&requirement_files, &read)?),
        Some(manager) => {
            let name = manager.lockfile().unwrap_or_default();
            let path = format!("{base}{name}");
            match read(&path)? {
                Some(text) => Some(match manager {
                    Manager::Uv => lockfile::uv::parse(&path, &text)?,
                    Manager::Poetry => lockfile::poetry::parse(&path, &text)?,
                    _ => lockfile::pdm::parse(&path, &text)?,
                }),
                None => None,
            }
        }
        None => None,
    };
    if let Some(lockfile) = &lockfile {
        apply(&mut projects, lockfile);
    }
    let graph = graph::build(&projects, lockfile.as_ref())?;

    let mut metadata = json!({
        "manager": manager.map(Manager::name),
        "lockfile": lockfile.as_ref().filter(|_| manager != Some(Manager::Requirements)).map(|l| &l.path),
        "unresolved": graph.unresolved,
    });
    if let Some(version) = lockfile.as_ref().and_then(|l| l.version.clone()) {
        metadata["lockfileVersion"] = version;
    }
    let mut limitations: Vec<&str> = vec![];
    match (manager, &lockfile) {
        (Some(Manager::Requirements), Some(lockfile)) => {
            metadata["requirements"] = json!(requirement_files);
            limitations.push(
                "Requirements files record no dependency graph: each pinned requirement is a direct dependency of the project, unless `# via` annotations from pip-compile or uv pip compile say what pulls it in. Packages the files don't pin aren't in the graph.",
            );
            if !lockfile.skipped.is_empty() {
                metadata["skipped"] = json!(lockfile.skipped);
                limitations.push(
                    "Requirement lines that don't pin one version with `==` (ranges, URLs, editable installs) aren't in the graph; metadata.skipped lists them.",
                );
            }
        }
        (_, Some(lockfile)) => {
            limitations.push(
                "Every extra and dependency group a project declares is included; a package's extras are followed only where a dependency in the graph requests them.",
            );
            if manager != Some(Manager::Uv) && locked_more_than_once(lockfile) {
                limitations.push(
                    "The lockfile doesn't record which copy of a package locked at several versions each dependency uses, so a dependency on one points at every copy.",
                );
            }
        }
        (_, None) => limitations.push(
            "No lockfile was read, so dependencies show their declared ranges without resolved versions or the packages they pull in.",
        ),
    }
    limitations.push(
        "Environment markers are recorded on relationships as `marker` but not evaluated: the graph covers every platform and Python version at once.",
    );
    metadata["limitations"] = json!(limitations);
    Ok(extraction("graph/v0", graph.entities, graph.relationships, Some(metadata)))
}

/// `inputs.requirements` (relative to the root), else the root's
/// `requirements*.txt` and `requirements/*.txt`, `requirements.txt` first.
fn requirement_files(definition: &Value, files: &[String], base: &str) -> Result<Vec<String>> {
    if let Some(value) = definition["inputs"].get("requirements") {
        let mut selected = vec![];
        for name in strings(value, "inputs.requirements")? {
            let pattern = glob(&format!("{base}{}", repository_path(&name)?))?;
            selected.extend(files.iter().filter(|file| pattern.is_match(file)).cloned());
        }
        selected.dedup();
        return Ok(selected);
    }
    let mut selected: Vec<String> = files
        .iter()
        .filter(|file| {
            let Some(relative) = file.strip_prefix(base) else {
                return false;
            };
            let in_directory = relative.strip_prefix("requirements/").is_some_and(|name| !name.contains('/'));
            relative.ends_with(".txt") && (in_directory || (relative.starts_with("requirements") && !relative.contains('/')))
        })
        .cloned()
        .collect();
    selected.sort_by_key(|file| (!file.ends_with("/requirements.txt") && file != "requirements.txt", file.clone()));
    Ok(selected)
}

/// The root project and, for a uv workspace, its members: each directory with a
/// `pyproject.toml` that a `members` glob matches and no `exclude` glob does.
/// The root is a project when it is named, declares dependencies, or has no members.
fn projects(cx: &Context, files: &[String], base: &str, manifest: Option<&Manifest>) -> Result<Vec<Project>> {
    let Some(manifest) = manifest else {
        return Ok(vec![Project {
            name: None,
            label: None,
            directory: String::new(),
            manifest: None,
            version: None,
            declarations: vec![],
        }]);
    };
    let mut projects = vec![project(manifest, "")?];
    if let Some((members, exclude)) = manifest.workspace() {
        let members = members.iter().map(|g| glob(g.trim_end_matches('/'))).collect::<Result<Vec<_>>>()?;
        let exclude = exclude.iter().map(|g| glob(g.trim_end_matches('/'))).collect::<Result<Vec<_>>>()?;
        let mut directories: Vec<&str> = files
            .iter()
            .filter_map(|file| file.strip_prefix(base)?.strip_suffix("/pyproject.toml"))
            .filter(|directory| members.iter().any(|g| g.is_match(directory)) && !exclude.iter().any(|g| g.is_match(directory)))
            .collect();
        directories.sort();
        for directory in directories {
            let path = format!("{base}{directory}/pyproject.toml");
            let member = Manifest {
                document: lockfile::toml(&cx.read_source(&path)?, &path)?,
                path,
            };
            projects.push(project(&member, directory)?);
        }
        let root = &projects[0];
        if root.name.is_none() && root.declarations.is_empty() && projects.len() > 1 {
            projects.remove(0);
        }
    }
    Ok(projects)
}

fn project(manifest: &Manifest, directory: &str) -> Result<Project> {
    Ok(Project {
        name: manifest.name().map(requirement::normalize),
        label: manifest.name().map(str::to_owned),
        directory: directory.to_owned(),
        manifest: Some(manifest.path.clone()),
        version: manifest.version().map(str::to_owned),
        declarations: manifest.declarations()?,
    })
}

/// What the lockfile records the projects declaring: a uv member's resolved
/// requirements replace its manifest's, and the root's (a virtual workspace's
/// dependency groups, requirements files' pins) are added to the root project.
fn apply(projects: &mut Vec<Project>, lockfile: &Lockfile) {
    for project in projects.iter_mut() {
        if let Some(declarations) = project.name.as_ref().and_then(|name| lockfile.projects.get(name)) {
            project.declarations = declarations.clone();
        }
    }
    if lockfile.root.is_empty() {
        return;
    }
    if projects.first().is_none_or(|p| !p.directory.is_empty()) {
        projects.insert(
            0,
            Project {
                name: None,
                label: None,
                directory: String::new(),
                manifest: None,
                version: None,
                declarations: vec![],
            },
        );
    }
    let root: &mut Vec<Declaration> = &mut projects[0].declarations;
    // A uv lockfile records what a virtual root's manifest declares; requirements files add to it.
    if lockfile.root.iter().all(|d| d.file.is_none()) {
        root.clear();
    }
    root.extend(lockfile.root.iter().cloned());
}

fn locked_more_than_once(lockfile: &Lockfile) -> bool {
    let mut names = BTreeSet::new();
    lockfile.packages.iter().any(|p| !names.insert(p.name.as_str()))
}
