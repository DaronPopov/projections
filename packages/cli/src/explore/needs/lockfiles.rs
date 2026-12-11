//! The lockfile need detector: a lockfile the proposal's extractor would read whose version it doesn't read (a newer
//! `bun.lock` than `workspace-dependencies` reads, say), so extracting fails until a Projections that reads it is
//! installed. `projections doctor` says the same of a definition.

use serde_json::Value;
use std::path::Path;

/// The lockfile detector: an `install` need, for a newer Projections, when the candidate's lockfile can't be read.
pub(super) fn detect(root: &Path, files: &[String], candidate: &Value) -> Vec<super::Need> {
    crate::doctor::lockfiles::unsupported(root, files, &candidate["definition"])
        .map(|message| super::Need::new(super::Kind::Install, message))
        .into_iter()
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    #[test]
    fn a_lockfile_newer_than_its_extractor_reads_is_a_need() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("package.json"), r#"{"name":"app"}"#).unwrap();
        std::fs::write(
            root.path().join("bun.lock"),
            r#"{"lockfileVersion": 4, "workspaces": {}, "packages": {}}"#,
        )
        .unwrap();
        let candidate = json!({"definition": {"id": "workspace-dependencies", "extractor": "workspace-dependencies"}});
        let files = ["bun.lock".to_owned(), "package.json".to_owned()];
        let found = super::detect(root.path(), &files, &candidate);
        assert_eq!(found.len(), 1, "{found:?}");
        assert!(
            found[0].message.starts_with("Cannot read bun.lock: lockfileVersion 4 is newer"),
            "{found:?}"
        );
        // A lockfile extraction doesn't list (Git ignores it) isn't read; nor is another extractor's.
        assert!(super::detect(root.path(), &files[1..], &candidate).is_empty());
        assert!(super::detect(root.path(), &files, &json!({"definition": {"extractor": "cargo-dependencies"}})).is_empty());
        // Nor is a symlink, which extraction refuses: it may name what never ends (`/dev/zero`).
        #[cfg(unix)]
        {
            std::fs::rename(root.path().join("bun.lock"), root.path().join("old.lock")).unwrap();
            std::os::unix::fs::symlink(root.path().join("old.lock"), root.path().join("bun.lock")).unwrap();
            assert!(super::detect(root.path(), &files, &candidate).is_empty());
        }
        // The version it reads needs nothing.
        std::fs::remove_file(root.path().join("bun.lock")).unwrap();
        std::fs::write(
            root.path().join("bun.lock"),
            r#"{"lockfileVersion": 3, "workspaces": {}, "packages": {}}"#,
        )
        .unwrap();
        assert!(super::detect(root.path(), &files, &candidate).is_empty());
    }
}
