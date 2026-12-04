//! `rust-public-api` proposals. A root `Cargo.toml` that is a package gets the extractor's one proposal, which documents
//! it. Otherwise (a virtual workspace manifest, or crates in subdirectories) `cargo rustdoc` needs a package, so each
//! library crate is proposed on its own with `inputs.package` (and its workspace's manifest), those the most other
//! crates depend on first, at most [`MOST`] of them: each runs `cargo rustdoc` on every revision a sweep tries.

use serde_json::{Value, json};
use std::path::Path;

use super::{candidate, slug};

pub(super) const EXTRACTOR: &str = "rust-public-api";

/// Library crates proposed at most.
const MOST: usize = 8;

/// What a `Cargo.toml` declares, read line by line: enough to propose, not to build.
#[derive(Debug, Default)]
struct Manifest {
    path: String,
    /// `[package] name`.
    package: Option<String>,
    workspace: bool,
    library: bool,
    /// Keys of its dependency tables (`[dependencies]`, `[dev-dependencies]`, `[target.….dependencies]`).
    dependencies: Vec<String>,
    /// `[workspace] members` and `exclude`: paths and globs relative to its directory.
    members: Vec<String>,
    exclude: Vec<String>,
}

/// A TOML string or key without its quotes, either kind.
fn unquoted(text: &str) -> String {
    text.trim().trim_matches(['"', '\'']).to_owned()
}

fn read(path: &str, text: &str, files: &[String]) -> Manifest {
    let mut manifest = Manifest {
        path: path.to_owned(),
        ..Manifest::default()
    };
    let mut section = String::new();
    // The workspace array a line continues (`members = [` over several lines).
    let mut array: Option<&str> = None;
    for line in text.lines() {
        let line = line.split('#').next().unwrap_or_default().trim();
        if let Some(name) = array {
            let (items, closed) = line.split_once(']').map_or((line, false), |(items, _)| (items, true));
            let list = if name == "members" {
                &mut manifest.members
            } else {
                &mut manifest.exclude
            };
            list.extend(items.split(',').map(unquoted).filter(|item| !item.is_empty()));
            if closed {
                array = None;
            }
            continue;
        }
        if let Some(header) = line.strip_prefix('[').and_then(|rest| rest.strip_suffix(']')) {
            section = header.trim_matches(['[', ']']).trim().to_owned();
            manifest.workspace |= section == "workspace";
            manifest.library |= section == "lib";
            // `[dependencies.serde]` names one dependency.
            if let Some((table, name)) = section.rsplit_once('.')
                && table.ends_with("dependencies")
            {
                manifest.dependencies.push(unquoted(name));
            }
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let key = unquoted(key);
        let key = key.as_str();
        if section == "package" && key == "name" {
            manifest.package = Some(unquoted(value));
        } else if section == "workspace"
            && (key == "members" || key == "exclude")
            && let Some(items) = value.trim().strip_prefix('[')
        {
            let (items, closed) = items.split_once(']').map_or((items, false), |(items, _)| (items, true));
            let list = if key == "members" {
                &mut manifest.members
            } else {
                &mut manifest.exclude
            };
            list.extend(items.split(',').map(unquoted).filter(|item| !item.is_empty()));
            if !closed {
                array = Some(if key == "members" { "members" } else { "exclude" });
            }
        } else if section.ends_with("dependencies") && !section.starts_with("workspace") {
            // `serde = "1"`, `serde = {…}`, `serde.workspace = true`
            manifest.dependencies.push(unquoted(key.split('.').next().unwrap_or(key)));
        }
    }
    let directory = path.strip_suffix("Cargo.toml").unwrap_or_default();
    manifest.library |= files.iter().any(|file| *file == format!("{directory}src/lib.rs"));
    manifest
}

/// The proposals for `files` (paths relative to the project at `root`); `None` for another extractor, or when the root
/// `Cargo.toml` is a package, which the extractor's own proposal documents.
pub(super) fn candidates(root: &Path, descriptor: &Value, files: &[String], authored: &[&Value]) -> Option<Vec<Value>> {
    if descriptor["id"] != EXTRACTOR {
        return None;
    }
    let project = crate::project::directory(root);
    let manifests: Vec<Manifest> = files
        .iter()
        .filter(|file| file.rsplit('/').next() == Some("Cargo.toml"))
        .filter_map(|file| Some(read(file, &std::fs::read_to_string(project.join(file)).ok()?, files)))
        .collect();
    if manifests
        .iter()
        .any(|manifest| manifest.path == "Cargo.toml" && manifest.package.is_some())
    {
        return None;
    }
    let crates: Vec<&Manifest> = manifests
        .iter()
        .filter(|manifest| manifest.library && manifest.package.is_some())
        .collect();
    let dependents = |name: &str| {
        manifests
            .iter()
            .filter(|manifest| manifest.package.as_deref() != Some(name) && manifest.dependencies.iter().any(|key| key == name))
            .count()
    };
    let mut ranked: Vec<(usize, &Manifest)> = crates
        .iter()
        .map(|manifest| (dependents(manifest.package.as_deref().unwrap_or_default()), *manifest))
        .collect();
    ranked.sort_by(|(a, left), (b, right)| b.cmp(a).then_with(|| left.path.cmp(&right.path)));
    let mut seen = std::collections::BTreeSet::new();
    Some(
        ranked
            .into_iter()
            .take(MOST)
            .map(|(_, manifest)| {
                let name = manifest.package.as_deref().unwrap_or_default();
                // The workspace whose members include the crate, else the crate's own manifest.
                let workspace = manifests
                    .iter()
                    .filter(|other| member(other, manifest))
                    .max_by_key(|other| other.path.len())
                    .map_or(manifest.path.as_str(), |other| other.path.as_str());
                let id = [slug(name)]
                    .into_iter()
                    .chain((2..).map(|number| format!("{}-{number}", slug(name))))
                    .map(|suffix| format!("{EXTRACTOR}-{suffix}"))
                    .find(|id| seen.insert(id.clone()))
                    .unwrap_or_default();
                let mut definition = descriptor["template"].clone();
                definition["id"] = json!(id);
                definition["title"] = json!(format!("{}: {name}", descriptor["title"].as_str().unwrap_or(EXTRACTOR)));
                definition["inputs"]["package"] = json!(name);
                if workspace != "Cargo.toml" {
                    definition["inputs"]["manifestPath"] = json!(workspace);
                }
                let adopted = authored
                    .iter()
                    .find(|item| item["id"] == id.as_str() || (item["extractor"] == EXTRACTOR && item["inputs"]["package"] == name))
                    .and_then(|item| item["id"].as_str());
                let basis = json!({"pattern": "**/Cargo.toml", "count": 1, "examples": [manifest.path], "file": manifest.path, "crates": crates.len()});
                candidate(descriptor, &id, basis, adopted, definition)
            })
            .collect(),
    )
}

/// Whether `workspace` is a workspace whose `members` include `manifest`'s crate, which its `exclude` doesn't leave out.
fn member(workspace: &Manifest, manifest: &Manifest) -> bool {
    let (Some(root), Some(directory)) = (workspace.path.strip_suffix("Cargo.toml"), manifest.path.strip_suffix("/Cargo.toml")) else {
        return false;
    };
    if !workspace.workspace {
        return false;
    }
    if workspace.path == manifest.path {
        return true;
    }
    let Some(relative) = directory.strip_prefix(root) else {
        return false;
    };
    let excluded = workspace
        .exclude
        .iter()
        .any(|path| relative == path.trim_end_matches('/') || relative.starts_with(&format!("{}/", path.trim_end_matches('/'))));
    !excluded
        && workspace
            .members
            .iter()
            .any(|pattern| super::glob(pattern.trim_end_matches('/')).is_ok_and(|glob| glob.is_match(relative)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_virtual_workspace_proposes_its_library_crates_most_depended_on_first() {
        let root = tempfile::tempdir().unwrap();
        let write = |path: &str, text: &str| {
            let path = root.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        };
        write(
            "Cargo.toml",
            "[workspace]\nmembers = [\n  \"crates/*\",\n  \"app\",\n]\nexclude = [\"crates/standalone\"]\n[workspace.dependencies]\nserde = \"1\"\n",
        );
        write("crates/core/Cargo.toml", "[package]\nname = 'acme-core'\n");
        write("crates/standalone/Cargo.toml", "[package]\nname = \"acme-standalone\"\n");
        write("crates/standalone/src/lib.rs", "");
        write("crates/core/src/lib.rs", "");
        write(
            "crates/ipc/Cargo.toml",
            "[package]\nname = \"acme-ipc\"\n[lib]\npath = \"lib.rs\"\n[dependencies]\nacme-core.workspace = true\n",
        );
        write(
            "app/Cargo.toml",
            "[package]\nname = \"acme-app\" # the binary\n[dependencies]\nacme-core = { path = \"../crates/core\" }\n[dependencies.acme-ipc]\npath = \"../crates/ipc\"\n",
        );
        write("app/src/main.rs", "");
        let files: Vec<String> = [
            "Cargo.toml",
            "crates/core/Cargo.toml",
            "crates/core/src/lib.rs",
            "crates/ipc/Cargo.toml",
            "crates/standalone/Cargo.toml",
            "crates/standalone/src/lib.rs",
            "app/Cargo.toml",
            "app/src/main.rs",
        ]
        .map(str::to_owned)
        .into();
        let descriptor = crate::extractors::catalog()["extractors"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["id"] == EXTRACTOR)
            .unwrap()
            .clone();
        let found = candidates(root.path(), &descriptor, &files, &[]).unwrap();
        let ids: Vec<&str> = found.iter().map(|candidate| candidate["id"].as_str().unwrap()).collect();
        // The binary isn't proposed; the crate two others depend on comes first.
        assert_eq!(
            ids,
            [
                "rust-public-api-acme-core",
                "rust-public-api-acme-ipc",
                "rust-public-api-acme-standalone"
            ]
        );
        // A single-quoted name loses its quotes, and a member is documented through its workspace.
        assert_eq!(
            found[0]["definition"]["inputs"],
            json!({"toolchain": "nightly", "package": "acme-core"})
        );
        assert_eq!(found[0]["basis"]["file"], "crates/core/Cargo.toml");
        assert_eq!(found[0]["basis"]["crates"], 3);
        // A crate the workspace excludes is documented through its own manifest.
        assert_eq!(
            found[2]["definition"]["inputs"],
            json!({"toolchain": "nightly", "package": "acme-standalone", "manifestPath": "crates/standalone/Cargo.toml"})
        );
        // A root package keeps the extractor's own proposal.
        write("Cargo.toml", "[package]\nname = \"acme\"\n[workspace]\n");
        assert!(candidates(root.path(), &descriptor, &files, &[]).is_none());
    }
}
