//! `python-dependencies` proposals. A project whose root holds a `pyproject.toml`, a lockfile or requirements files gets
//! the extractor's one proposal, which reads the root. Otherwise each top-most directory holding a `pyproject.toml` or a
//! lockfile (a workspace's members are under it) is proposed with `inputs.root`, at most [`MOST`] of them, by path.

use serde_json::{Value, json};

use super::{candidate, slug};

pub(super) const EXTRACTOR: &str = "python-dependencies";

/// Nested Python projects proposed at most.
const MOST: usize = 8;

/// Files that make their directory a Python project root.
const ROOTS: [&str; 4] = ["pyproject.toml", "uv.lock", "poetry.lock", "pdm.lock"];

/// The proposals from the detected files `matched` (pattern, file); `None` for another extractor, or when the root is a
/// Python project, which the extractor's own proposal reads.
pub(super) fn candidates(descriptor: &Value, matched: &[(&str, &String)], authored: &[&Value]) -> Option<Vec<Value>> {
    if descriptor["id"] != EXTRACTOR
        || matched
            .iter()
            .any(|(_, file)| !file.contains('/') || file.starts_with("requirements/"))
    {
        return None;
    }
    let mut directories: Vec<(&str, &str, &String)> = matched
        .iter()
        .filter_map(|(pattern, file)| {
            let (directory, name) = file.rsplit_once('/')?;
            ROOTS.contains(&name).then_some((directory, *pattern, *file))
        })
        .collect();
    directories.sort_by(|a, b| a.0.cmp(b.0));
    directories.dedup_by(|later, earlier| later.0 == earlier.0);
    let top: Vec<(&str, &str, &String)> = directories
        .iter()
        .filter(|(directory, ..)| {
            !directories
                .iter()
                .any(|(other, ..)| other != directory && directory.starts_with(&format!("{other}/")))
        })
        .copied()
        .collect();
    let mut seen = std::collections::BTreeSet::new();
    Some(
        top.iter()
            .take(MOST)
            .map(|(directory, pattern, file)| {
                let id = [slug(directory)]
                    .into_iter()
                    .chain((2..).map(|number| format!("{}-{number}", slug(directory))))
                    .map(|suffix| format!("{EXTRACTOR}-{suffix}"))
                    .find(|id| seen.insert(id.clone()))
                    .unwrap_or_default();
                let mut definition = descriptor["template"].clone();
                definition["id"] = json!(id);
                definition["title"] = json!(format!("{}: {directory}", descriptor["title"].as_str().unwrap_or(EXTRACTOR)));
                definition["inputs"] = json!({"root": directory});
                let adopted = authored
                    .iter()
                    .find(|item| item["id"] == id.as_str() || (item["extractor"] == EXTRACTOR && item["inputs"]["root"] == *directory))
                    .and_then(|item| item["id"].as_str());
                let basis = json!({"pattern": pattern, "count": 1, "examples": [file], "file": file, "projects": top.len()});
                candidate(descriptor, &id, basis, adopted, definition)
            })
            .collect(),
    )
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

    fn matched(files: &[String]) -> Vec<(&'static str, &String)> {
        files.iter().map(|file| ("**/pyproject.toml", file)).collect()
    }

    #[test]
    fn a_root_project_keeps_the_extractors_own_proposal() {
        let files: Vec<String> = ["pyproject.toml", "uv.lock", "packages/api/pyproject.toml"]
            .map(str::to_owned)
            .into();
        assert!(candidates(&descriptor(), &matched(&files), &[]).is_none());
        let files: Vec<String> = ["requirements.txt"].map(str::to_owned).into();
        assert!(candidates(&descriptor(), &matched(&files), &[]).is_none());
        assert!(candidates(&json!({"id": "cargo-dependencies"}), &[], &[]).is_none());
    }

    #[test]
    fn nested_projects_are_proposed_at_their_top_most_directories() {
        let files: Vec<String> = [
            "backend/pyproject.toml",
            "backend/uv.lock",
            "backend/packages/api/pyproject.toml",
            "services/worker/poetry.lock",
            "services/worker/pyproject.toml",
        ]
        .map(str::to_owned)
        .into();
        let adopted = json!({"id": "worker-deps", "extractor": EXTRACTOR, "inputs": {"root": "services/worker"}});
        let found = candidates(&descriptor(), &matched(&files), &[&adopted]).unwrap();
        let summary: Vec<(&str, &Value, &Value)> = found
            .iter()
            .map(|c| (c["id"].as_str().unwrap(), &c["definition"]["inputs"]["root"], &c["adopted"]))
            .collect();
        assert_eq!(
            summary,
            [
                ("python-dependencies-backend", &json!("backend"), &Value::Null),
                (
                    "python-dependencies-services-worker",
                    &json!("services/worker"),
                    &json!("worker-deps")
                ),
            ]
        );
        assert_eq!(found[0]["definition"]["title"], "Python dependencies: backend");
        assert_eq!(found[0]["requiresTrust"], false);
    }
}
