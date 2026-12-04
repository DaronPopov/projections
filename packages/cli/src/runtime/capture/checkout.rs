//! The checkout on disk as a commit, without Git (`--checkout COMMIT`): CI
//! knows the commit it checked out, so its files are read from disk, less what
//! `.gitignore` files and `.git/info/exclude` ignore, and recorded as that commit.

use std::path::Path;

use anyhow::{Context, Result, bail, ensure};
use serde_json::json;

use super::Listing;
use crate::runtime::{
    Runner,
    revision::{Revision, Storage, mode, windows_symlink},
};

/// Whether `commit` is a full lowercase Git object ID.
pub(in crate::runtime) fn valid_commit(commit: &str) -> bool {
    [40, 64].contains(&commit.len()) && commit.bytes().all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
}

/// The files under `root` that Git wouldn't ignore, walked without following
/// links: regular files and symlinks, with their modes. Nested repositories
/// are skipped as Git skips them.
fn listing(root: &Path, paths: Option<&[String]>) -> Result<Listing> {
    let walk = ignore::WalkBuilder::new(root)
        .standard_filters(false)
        .git_ignore(true)
        .git_exclude(true)
        .require_git(false)
        .follow_links(false)
        .filter_entry(|entry| entry.file_name() != ".git")
        .build();
    let mut listing = Listing::default();
    for entry in walk {
        let entry = entry?;
        let path = entry.path();
        let Ok(relative) = path.strip_prefix(root) else { continue };
        if relative.as_os_str().is_empty() {
            continue;
        }
        let filename = relative
            .to_str()
            .with_context(|| format!("{} is not UTF-8", relative.display()))?
            .replace(std::path::MAIN_SEPARATOR, "/");
        let metadata = std::fs::symlink_metadata(path)?;
        if metadata.is_dir() {
            continue;
        }
        if paths.is_some_and(|paths| {
            !paths
                .iter()
                .any(|scope| filename == *scope || filename.starts_with(&format!("{scope}/")))
        }) {
            continue;
        }
        if !listing.admits(&filename)? {
            continue;
        }
        let nested = relative
            .ancestors()
            .skip(1)
            .filter(|ancestor| !ancestor.as_os_str().is_empty())
            .find(|ancestor| root.join(ancestor).join(".git").exists());
        if let Some(nested) = nested {
            let nested = nested.to_string_lossy().replace(std::path::MAIN_SEPARATOR, "/");
            if !listing.skipped.contains(&nested) {
                listing.skipped.push(nested);
            }
            continue;
        }
        if (!metadata.is_file() && !metadata.is_symlink()) || windows_symlink(mode(&metadata)) {
            listing.skipped.push(filename);
            continue;
        }
        listing.add(&filename, mode(&metadata), None);
    }
    listing.files.sort();
    listing.skipped.sort();
    Ok(listing)
}

impl Runner {
    /// Whether CI's artifacts may supply `examined`: a commit, extracted with
    /// the same environment file, and not the checkout a `--checkout` run
    /// extracts itself.
    pub(in crate::runtime) fn ci_may_supply(&self, examined: &Revision, program: &Revision) -> Result<bool> {
        Ok(examined.is_commit() && self.checkout.is_none() && self.same_environment(examined, program)?)
    }

    /// Gives an extractor of the checkout its files in `repository.files`, a
    /// file of NUL-separated paths, so it lists them without asking Git
    /// either. The file lasts as long as the returned handle.
    pub(in crate::runtime) fn list_checkout(
        &self,
        request: &mut serde_json::Value,
        examined: &Revision,
    ) -> Result<Option<tempfile::NamedTempFile>> {
        if self.checkout.is_none() || request["repository"]["mode"] != "in-place" {
            return Ok(None);
        }
        let mut file = tempfile::Builder::new().prefix("projections-files-").tempfile()?;
        std::io::Write::write_all(&mut file, examined.files.join("\0").as_bytes())?;
        request["repository"]["files"] = json!({"file": file.path()});
        Ok(Some(file))
    }

    /// The checkout as the commit `--checkout` names, when `reference` is it.
    pub(in crate::runtime) fn checkout_revision(&self, commit: &str, reference: &str, paths: Option<&[String]>) -> Result<Revision> {
        if !matches!(reference, "working-tree" | "HEAD") && reference != commit {
            bail!("With --checkout, only the checkout ({commit}) can be extracted, not {reference}");
        }
        let root = self.repository_root()?;
        ensure!(root.is_dir(), "The checkout {} is not a directory", root.display());
        Ok(listing(&root, paths)?.revision(
            Storage::InPlace(root),
            json!({"kind": "commit", "ref": commit, "commit": commit, "dirty": false}),
            None,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_checkout_is_what_gitignore_leaves_without_a_repository() {
        let root = tempfile::tempdir().unwrap();
        let write = |path: &str, text: &str| {
            let path = root.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        };
        write(".gitignore", "target/\n*.log\n");
        write("src/main.rs", "fn main() {}\n");
        write("src/.gitignore", "generated.rs\n");
        write("src/generated.rs", "\n");
        write("target/out.txt", "built\n");
        write("debug.log", "\n");
        write(".git/HEAD", "ref: refs/heads/main\n");
        write(".git/info/exclude", "local.txt\n");
        write("local.txt", "\n");
        write("vendor/lib/.git/HEAD", "\n");
        write("vendor/lib/file.txt", "\n");
        let listed = listing(root.path(), None).unwrap();
        assert_eq!(listed.files, [".gitignore", "src/.gitignore", "src/main.rs"]);
        assert_eq!(listed.skipped, ["vendor/lib"]);
        assert_eq!(
            listing(root.path(), Some(&["src".into()])).unwrap().files,
            ["src/.gitignore", "src/main.rs"]
        );
    }

    #[test]
    fn a_commit_is_a_full_object_id() {
        assert!(valid_commit(&"a".repeat(40)));
        assert!(!valid_commit("HEAD") && !valid_commit(&"A".repeat(40)));
    }
}
