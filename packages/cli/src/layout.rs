//! Where a projection's files are in a definition directory (`.github/projections`
//! or `.projections`). Each projection is a folder named after its ID, holding
//! its definition under a fixed name, as `.github/actions/<name>/action.yml` and
//! `.github/skills/<name>/SKILL.md` do:
//!
//! ```text
//! .github/projections/<id>/
//!   projection.json        the definition; its `id` is the folder's name
//!   rules.yaml             structural rules
//!   rules.test.yaml        their tests
//!   comparator.yaml        a custom comparator, which the definition names
//!   comparator.test.yaml   its tests
//!   ...                    the projection's own code, scenarios and fixtures
//! ```
//!
//! The flat layout that came before (`<id>.json`, `<id>.rules.yaml` and
//! `<id>.rules.test.yaml` side by side in the definition directory) is still
//! read, for one release, with a warning that names `projections migrate`.
//! A projection defined in both layouts is an error, never a silent choice.

use std::{
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

/// A projection folder's definition file.
pub const DEFINITION: &str = "projection.json";
/// A projection folder's rules file, and the other extension it may have.
pub const RULES: [&str; 2] = ["rules.yaml", "rules.yml"];
/// A projection folder's rule tests file, and the other extension it may have.
pub const RULE_TESTS: [&str; 2] = ["rules.test.yaml", "rules.test.yml"];
/// A projection folder's custom comparator file, which its definition names.
pub const COMPARATOR: &str = "comparator.yaml";
/// The tests beside [`COMPARATOR`].
pub const COMPARATOR_TESTS: &str = "comparator.test.yaml";
/// The command that moves flat projections into their folders.
pub const MIGRATE: &str = "projections migrate";

/// How a definition file is laid out in its definition directory.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Layout {
    /// `<id>/projection.json`: the canonical layout.
    Folder,
    /// `<name>.json` directly in the definition directory: deprecated.
    Flat,
}

/// A definition file in a definition directory, repository-relative.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct DefinitionFile {
    pub layout: Layout,
    pub path: String,
    /// The folder's name, the projection's ID, for [`Layout::Folder`].
    pub folder: Option<String>,
}

/// What `name`, a `/`-separated path relative to a definition directory, is:
/// a folder's definition (`<id>/projection.json`), a flat definition (a `.json`
/// file directly in it other than the environment file) or neither.
pub fn classify(name: &str) -> Option<(Layout, Option<&str>)> {
    match name.split_once('/') {
        Some((folder, DEFINITION)) if !folder.is_empty() => Some((Layout::Folder, Some(folder))),
        Some(_) => None,
        None if name.ends_with(".json") && name != crate::environment::FILE => Some((Layout::Flat, None)),
        None => None,
    }
}

/// The definition files among `files` (repository-relative) in `directory`
/// (a repository-relative definition directory): folders first, then flat
/// ones, each sorted by path.
pub fn definition_files<'a>(directory: &str, files: impl IntoIterator<Item = &'a String>) -> Vec<DefinitionFile> {
    let prefix = format!("{directory}/");
    let mut found: Vec<DefinitionFile> = files
        .into_iter()
        .filter_map(|file| {
            let (layout, folder) = classify(file.strip_prefix(&prefix)?)?;
            Some(DefinitionFile {
                layout,
                path: file.clone(),
                folder: folder.map(str::to_owned),
            })
        })
        .collect();
    found.sort();
    found
}

/// The definition files in `directory` (relative to `root`) on disk, as
/// [`definition_files`] finds them in a revision. A directory that can't be
/// read has none.
pub fn definition_files_on_disk(root: &Path, directory: &str) -> Vec<(PathBuf, Layout)> {
    let base = root.join(directory);
    let Ok(entries) = std::fs::read_dir(&base) else {
        return Vec::new();
    };
    let mut found = Vec::new();
    for entry in entries.filter_map(Result::ok) {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(kind) = entry.file_type() else { continue };
        // A symlink is listed as what its name says it is, so whoever reads it refuses it rather than missing it.
        let file = entry.path().join(DEFINITION);
        if (kind.is_dir() || kind.is_symlink()) && std::fs::symlink_metadata(&file).is_ok() {
            found.push((Layout::Folder, file));
        } else if !kind.is_dir() && classify(&name).is_some() {
            found.push((Layout::Flat, entry.path()));
        }
    }
    found.sort();
    found.into_iter().map(|(layout, path)| (path, layout)).collect()
}

/// Projection `id`'s definition file in `directory` in the folder layout.
pub fn folder_definition(directory: &str, id: &str) -> String {
    format!("{directory}/{id}/{DEFINITION}")
}

/// Projection `id`'s definition file in `directory` in the deprecated flat layout.
pub fn flat_definition(directory: &str, id: &str) -> String {
    format!("{directory}/{id}.json")
}

/// Every file that may hold projection `id`'s rules or their tests in
/// `directory`: its folder's, then the flat layout's.
pub fn rules_candidates(directory: &str, id: &str) -> Vec<String> {
    let folder = RULES.iter().chain(&RULE_TESTS).map(|name| format!("{directory}/{id}/{name}"));
    let flat = ["yaml", "yml"]
        .map(|extension| format!("{directory}/{id}.rules.{extension}"))
        .into_iter()
        .chain(["yaml", "yml"].map(|extension| format!("{directory}/{id}.rules.test.{extension}")));
    folder.chain(flat).collect()
}

/// Whether `path` is a rules tests file: `rules.test.yaml` in a folder, or a
/// flat `<id>.rules.test.yaml` (or `.yml`).
pub fn is_rule_tests(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    RULE_TESTS
        .iter()
        .any(|tests| name == *tests || name.ends_with(&format!(".{tests}")))
}

/// The rules file a rules tests file tests: beside it, without `.test`.
pub fn rules_for_tests(path: &str) -> String {
    match path.rfind("rules.test.") {
        Some(at) => format!("{}rules.{}", &path[..at], &path[at + "rules.test.".len()..]),
        None => path.to_owned(),
    }
}

/// The tests file beside a rules file: `rules.test.yaml` for `rules.yaml`,
/// `<id>.rules.test.yaml` for `<id>.rules.yaml`.
pub fn tests_for_rules(path: &str) -> String {
    match path.rfind("rules.") {
        Some(at) => format!("{}rules.test.{}", &path[..at], &path[at + "rules.".len()..]),
        None => path.to_owned(),
    }
}

/// Whether `path` is a comparator file worth offering every projection: one
/// named `<name>.comparator.yaml`, or a projection folder's `comparator.yaml`
/// (a file of that bare name elsewhere may be anything).
pub fn is_listed_comparator(path: &str) -> bool {
    if !projections_comparator_runtime::is_comparator_file(path) {
        return false;
    }
    let mut parts = path.rsplit('/');
    let name = parts.next().unwrap_or(path);
    if name.contains(".comparator.") {
        return true;
    }
    let _folder = parts.next();
    let rest: Vec<&str> = parts.collect();
    let directory: Vec<&str> = rest.into_iter().rev().collect();
    let directory = directory.join("/");
    crate::project::DIRECTORIES
        .iter()
        .any(|known| directory == *known || directory.ends_with(&format!("/{known}")))
}

/// The deprecation warning for a file at `path` in the flat layout, which
/// `projections migrate` moves to `destination`.
pub fn flat_warning(path: &str, destination: &str) -> String {
    format!(
        "projections: warning: {path} uses the flat projection layout, which is deprecated and will stop being read in a future release: run `{MIGRATE}` to move it to {destination}"
    )
}

/// The warning for several files in the flat layout, `first` and `others` more, which `projections migrate` moves
/// into their projections' folders.
pub fn flat_summary(first: &str, others: usize) -> String {
    let files = if others == 1 { "file" } else { "files" };
    format!(
        "projections: warning: {first} and {others} other {files} each uses the flat projection layout, which is deprecated and will stop being read in a future release: run `{MIGRATE}` to move them into their projections' folders"
    )
}

/// Whether this process has warned of the flat layout.
static WARNED: AtomicBool = AtomicBool::new(false);

/// Warns on standard error, once per process, of files in the flat layout (`(path, destination)`,
/// repository-relative) that are in the working tree of the repository at `root`: one line, whichever projections the
/// command reads and however many revisions it reads them at, since `projections migrate` moves them all. An old
/// commit's flat files, which nobody can migrate, are no reason to warn.
pub fn warn_flat(root: &Path, flat: &[(String, String)]) {
    let present: Vec<&(String, String)> = flat.iter().filter(|(path, _)| root.join(path).is_file()).collect();
    let Some((path, destination)) = present.first() else {
        return;
    };
    if WARNED.swap(true, Ordering::Relaxed) {
        return;
    }
    match present.len() {
        1 => eprintln!("{}", flat_warning(path, destination)),
        count => eprintln!("{}", flat_summary(path, count - 1)),
    }
}

/// Where `projections migrate` moves projection `id`'s flat rules or rule
/// tests file at `path` in `directory`.
pub fn folder_rules(directory: &str, id: &str, path: &str) -> String {
    let extension = path.rsplit('.').next().unwrap_or("yaml");
    let name = if is_rule_tests(path) { "rules.test" } else { "rules" };
    format!("{directory}/{id}/{name}.{extension}")
}

/// Whether `path` is a flat rules or rule tests file of projection `id` in `directory`.
pub fn is_flat_rules(directory: &str, id: &str, path: &str) -> bool {
    path.strip_prefix(&format!("{directory}/{id}."))
        .is_some_and(|rest| !rest.contains('/'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_are_classified_by_where_they_are() {
        assert_eq!(classify("map/projection.json"), Some((Layout::Folder, Some("map"))));
        assert_eq!(classify("map.json"), Some((Layout::Flat, None)));
        assert_eq!(classify("environment.json"), None);
        assert_eq!(classify("map/renderer/package.json"), None);
        assert_eq!(classify("map/tsconfig.json"), None);
        assert_eq!(classify("map.rules.yaml"), None);
        assert_eq!(classify("/projection.json"), None);
    }

    #[test]
    fn definition_files_list_folders_before_flat_files() {
        let files: Vec<String> = [
            ".github/projections/a.json",
            ".github/projections/b/projection.json",
            ".github/projections/b/extract.mjs",
            ".github/projections/environment.json",
            "elsewhere/c/projection.json",
        ]
        .map(str::to_owned)
        .into();
        let found = definition_files(".github/projections", &files);
        let paths: Vec<(&str, Layout)> = found.iter().map(|file| (file.path.as_str(), file.layout)).collect();
        assert_eq!(
            paths,
            [
                (".github/projections/b/projection.json", Layout::Folder),
                (".github/projections/a.json", Layout::Flat)
            ]
        );
        assert_eq!(found[0].folder.as_deref(), Some("b"));
    }

    #[test]
    fn rules_and_their_tests_pair_in_both_layouts() {
        assert!(is_rule_tests("d/map/rules.test.yaml"));
        assert!(is_rule_tests("d/map.rules.test.yml"));
        assert!(!is_rule_tests("d/map/rules.yaml"));
        assert!(!is_rule_tests("d/map.rules.yaml"));
        assert_eq!(rules_for_tests("d/map/rules.test.yaml"), "d/map/rules.yaml");
        assert_eq!(rules_for_tests("d/map.rules.test.yml"), "d/map.rules.yml");
        assert_eq!(tests_for_rules("d/map/rules.yaml"), "d/map/rules.test.yaml");
        assert_eq!(tests_for_rules("d/map.rules.yml"), "d/map.rules.test.yml");
        assert_eq!(
            rules_candidates("d", "map")[..2],
            ["d/map/rules.yaml".to_owned(), "d/map/rules.yml".to_owned()]
        );
        assert_eq!(folder_rules("d", "map", "d/map.rules.test.yml"), "d/map/rules.test.yml");
        assert_eq!(folder_rules("d", "map", "d/map.rules.yaml"), "d/map/rules.yaml");
        assert!(is_flat_rules("d", "map", "d/map.rules.yaml"));
        assert!(!is_flat_rules("d", "map", "d/map/rules.yaml"));
    }

    #[test]
    fn bare_comparator_files_are_listed_only_in_projection_folders() {
        assert!(is_listed_comparator("tools/order.comparator.yaml"));
        assert!(is_listed_comparator(".github/projections/map/comparator.yaml"));
        assert!(is_listed_comparator("opensource/.projections/map/comparator.yml"));
        assert!(!is_listed_comparator("config/comparator.yaml"));
        assert!(!is_listed_comparator("comparator.yaml"));
    }

    #[test]
    fn the_warning_names_the_migrate_command_and_the_new_path() {
        let warning = flat_warning(".github/projections/map.json", ".github/projections/map/projection.json");
        assert!(warning.contains("`projections migrate`"), "{warning}");
        assert!(warning.ends_with(".github/projections/map/projection.json"), "{warning}");
    }
}
