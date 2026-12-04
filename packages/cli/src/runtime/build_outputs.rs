//! A definition's build outputs (`execution.buildOutputs`): files an earlier
//! build step produced, such as exported reports or indexes, rather than files
//! the revision tracks. Git usually ignores them, so the examined tree can't
//! say what they hold; they're read from disk where the revision is on disk and
//! something produced them for it (the checkout, extracted in place, or a fresh
//! copy the environment's prepare steps ran in), and are unavailable everywhere
//! else.

use std::path::Path;

use anyhow::{Result, bail};
use globset::{GlobBuilder, GlobSet, GlobSetBuilder};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use super::{Runner, effective_scope, placement::Placement, revision::Revision, short};

/// The most files a definition's build outputs may match.
const MAX_FILES: usize = 10_000;

/// A definition's build outputs couldn't be found where it was extracted, so
/// the extractor didn't run: an extraction without them would describe a
/// revision that doesn't exist, not this one.
#[derive(Debug)]
pub struct BuildOutputsUnavailable(pub String);

impl std::fmt::Display for BuildOutputsUnavailable {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl std::error::Error for BuildOutputsUnavailable {}

/// The globs a definition declares in `execution.buildOutputs`, relative to its project.
pub(super) fn declared(definition: &Value) -> Vec<String> {
    definition["execution"]["buildOutputs"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect()
}

/// The directory a glob's matches are all under: its leading segments without
/// glob syntax.
fn base(glob: &str) -> &str {
    let mut end = 0;
    for (index, part) in glob.split('/').enumerate() {
        if part.contains(['*', '?', '[', '{']) {
            break;
        }
        end = if index == 0 { part.len() } else { end + 1 + part.len() };
    }
    &glob[..end]
}

fn matcher(glob: &str) -> Result<GlobSet> {
    let mut set = GlobSetBuilder::new();
    set.add(GlobBuilder::new(glob).literal_separator(true).build()?);
    Ok(set.build()?)
}

/// The regular files under the directory `project` of `root` each glob (relative
/// to that project) matches, repository-relative, and the globs that match none.
/// Ignored files count; symbolic links and Git's own directories don't, and
/// directories are walked without following links. The project's own path is
/// literal: glob syntax in its name matches only itself.
pub(super) fn find(root: &Path, project: &str, globs: &[String]) -> Result<(Vec<String>, Vec<String>)> {
    let mut found = std::collections::BTreeSet::new();
    let mut missing = Vec::new();
    let within = |relative: &str| -> Option<String> {
        if project.is_empty() {
            Some(relative.to_owned())
        } else {
            relative.strip_prefix(project)?.strip_prefix('/').map(str::to_owned)
        }
    };
    for glob in globs {
        let set = matcher(glob)?;
        let start = match (project, base(glob)) {
            ("", base) => base.to_owned(),
            (project, "") => project.to_owned(),
            (project, base) => format!("{project}/{base}"),
        };
        let start = start.as_str();
        // Walked from the root, so no directory on the way is a link either.
        let toward = |relative: &str| {
            start.is_empty()
                || relative == start
                || start.strip_prefix(relative).is_some_and(|rest| rest.starts_with('/'))
                || relative.strip_prefix(start).is_some_and(|rest| rest.starts_with('/'))
        };
        let mut matched = false;
        let mut pending = vec![String::new()];
        while let Some(relative) = pending.pop() {
            let path = if relative.is_empty() {
                root.to_path_buf()
            } else {
                root.join(&relative)
            };
            let Ok(stat) = std::fs::symlink_metadata(&path) else { continue };
            if stat.is_file() {
                if within(&relative).is_some_and(|path| set.is_match(path)) {
                    matched = true;
                    found.insert(relative);
                    if found.len() > MAX_FILES {
                        bail!("execution.buildOutputs matches more than {MAX_FILES} files; narrow its globs");
                    }
                }
            } else if stat.is_dir() {
                for entry in std::fs::read_dir(&path)? {
                    let entry = entry?;
                    let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                        continue;
                    };
                    if name == ".git" {
                        continue;
                    }
                    let child = if relative.is_empty() { name } else { format!("{relative}/{name}") };
                    if toward(&child) {
                        pending.push(child);
                    }
                }
            }
        }
        if !matched {
            missing.push(glob.clone());
        }
    }
    Ok((found.into_iter().collect(), missing))
}

/// Each file's `{path, sha256}`, reading it from `root`.
pub(super) fn digests(root: &Path, files: &[String]) -> Result<Vec<Value>> {
    files
        .iter()
        .map(|file| {
            let mut hasher = Sha256::new();
            let mut reader = std::fs::File::open(root.join(file))?;
            std::io::copy(&mut reader, &mut hasher)?;
            Ok(json!({"path": file, "sha256": format!("{:x}", hasher.finalize())}))
        })
        .collect()
}

impl Runner {
    /// The build outputs a placed extractor is given, `{path, sha256}` each, or
    /// [`BuildOutputsUnavailable`] when a declared glob matches nothing where it
    /// runs. They're looked for in the checkout extracted in place, and in a
    /// fresh copy once the environment's prepare steps ran there: a reused
    /// workspace, or a copy seeded from the checkout, may hold another
    /// revision's.
    pub(super) fn build_outputs(&self, examined: &Revision, definition: &Value, placement: &mut Placement) -> Result<Vec<Value>> {
        let globs = declared(definition);
        if globs.is_empty() {
            return Ok(Vec::new());
        }
        let revision = match examined.repository["kind"].as_str() {
            Some("commit") => short(examined.repository["commit"].as_str().unwrap_or_default()).to_owned(),
            _ => "the working tree".to_owned(),
        };
        let fresh = placement.mode == "materialized" && placement.strategy == Some("fresh") && !placement.prepared.is_empty();
        let root = placement.root.clone().filter(|_| placement.mode == "in-place" || fresh);
        let Some(root) = root else {
            let read = match placement.mode {
                "git-objects" => "read from Git objects, which hold only what the commit tracks",
                "workspace" => "extracted in a reused workspace, which may hold another revision's build output",
                _ => "extracted in a temporary copy where no prepare step produced them",
            };
            bail!(BuildOutputsUnavailable(format!(
                "Build outputs unavailable at {revision}: it was {read} ({}). Extract the checkout in place after the step that produces them, reuse its CI extraction (--ci), or declare prepare steps in .github/projections/environment.json that produce them and extract with --trust --workspace fresh",
                globs.join(", ")
            )));
        };
        let (files, missing) = find(&root, crate::project::prefix(), &globs)?;
        if !missing.is_empty() {
            let produced = if placement.mode == "in-place" {
                "Run the step that produces them before extracting"
            } else {
                "The environment's prepare steps didn't produce them"
            };
            bail!(BuildOutputsUnavailable(format!(
                "Build outputs unavailable at {revision}: no file matches {}. {produced}",
                missing.join(", ")
            )));
        }
        if let Some(scope) = effective_scope(definition)
            && let Some(outside) = files.iter().find(|file| !projections_extractor_sdk::within(&scope, file))
        {
            bail!(
                "Build output {outside} is outside the definition's scope ({}); add it to execution.scope",
                scope.join(", ")
            );
        }
        placement.limitations.push(format!(
            "Read {} matching execution.buildOutputs ({}) from disk: build output the examined tree doesn't hold, recorded with its digests.",
            if files.len() == 1 { "1 file".to_owned() } else { format!("{} files", files.len()) },
            globs.join(", ")
        ));
        digests(&root, &files)
    }

    /// Labels the extraction `stale` when the build outputs its extractor was
    /// given no longer hold what they did when it started.
    pub(super) fn check_build_outputs(&self, placement: &mut Placement) -> Result<()> {
        let Some(root) = &placement.root else { return Ok(()) };
        if placement.build_outputs.is_empty() {
            return Ok(());
        }
        let files: Vec<String> = placement
            .build_outputs
            .iter()
            .filter_map(|file| file["path"].as_str().map(str::to_owned))
            .collect();
        if !digests(root, &files).is_ok_and(|now| now == placement.build_outputs) {
            placement.fidelity = "stale";
            placement.limitations.push(
                "Build outputs changed while the extractor ran, so this extraction may describe neither version; extract again.".into(),
            );
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_glob_is_walked_from_its_literal_directory() {
        assert_eq!(base("target/rewrite/datatables/**/*.csv"), "target/rewrite/datatables");
        assert_eq!(base("index.scip"), "index.scip");
        assert_eq!(base("**/*.csv"), "");
        assert_eq!(base("build/report-*.json"), "build");
    }

    #[test]
    fn finds_ignored_files_and_names_globs_that_match_nothing() {
        let root = tempfile::tempdir().unwrap();
        let tables = root.path().join("target/rewrite/datatables/2026-12-04_10-00-00");
        std::fs::create_dir_all(&tables).unwrap();
        std::fs::write(tables.join("org.openrewrite.java.table.TypeUses.csv"), "a\n").unwrap();
        std::fs::write(tables.join("notes.txt"), "b\n").unwrap();
        std::fs::write(root.path().join(".gitignore"), "target/\n").unwrap();
        let (files, missing) = find(
            root.path(),
            "",
            &["target/rewrite/datatables/**/*.csv".into(), "coverage/**/*.xml".into()],
        )
        .unwrap();
        assert_eq!(
            files,
            ["target/rewrite/datatables/2026-12-04_10-00-00/org.openrewrite.java.table.TypeUses.csv"]
        );
        assert_eq!(missing, ["coverage/**/*.xml"]);
        let digests = digests(root.path(), &files).unwrap();
        assert_eq!(
            digests[0]["sha256"],
            "87428fc522803d31065e7bce3cf03fe475096631e5e07bbd7a0fde60c4cf25c7"
        );
    }

    #[test]
    fn a_nested_project_s_globs_match_beneath_its_literal_directory() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("packages/app[1]")).unwrap();
        std::fs::write(root.path().join("packages/app[1]/index.scip"), "x").unwrap();
        std::fs::create_dir_all(root.path().join("packages/app1")).unwrap();
        std::fs::write(root.path().join("packages/app1/index.scip"), "y").unwrap();
        std::fs::write(root.path().join("index.scip"), "z").unwrap();
        let (files, missing) = find(root.path(), "packages/app[1]", &["index.scip".into(), "*.scip".into()]).unwrap();
        assert_eq!(files, ["packages/app[1]/index.scip"]);
        assert!(missing.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn symbolic_links_are_neither_matched_nor_followed() {
        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("secret.csv"), "x\n").unwrap();
        std::fs::create_dir_all(root.path().join("build")).unwrap();
        std::os::unix::fs::symlink(outside.path(), root.path().join("build/linked")).unwrap();
        std::os::unix::fs::symlink(outside.path().join("secret.csv"), root.path().join("build/direct.csv")).unwrap();
        std::os::unix::fs::symlink(outside.path(), root.path().join("target")).unwrap();
        let (files, missing) = find(root.path(), "", &["build/**/*.csv".into(), "target/*.csv".into()]).unwrap();
        assert!(files.is_empty());
        assert_eq!(missing, ["build/**/*.csv", "target/*.csv"]);
    }
}
