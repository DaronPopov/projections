//! The definitions explore marks candidates adopted by.

use crate::runtime::Runner;
use anyhow::{Context, Result};
use serde_json::Value;
use std::path::Path;

/// The definitions the repository authors, never a session's trials: none
/// when it authors none. When they can't be read (a definition directory
/// that is a symlink, a file that can't be read), which candidates are
/// adopted is unknown, so this fails rather than proposing them all as new.
pub(super) fn authored(runner: &Runner, root: &Path) -> Result<Vec<Value>> {
    if !definitions_present(root) {
        return Ok(Vec::new());
    }
    runner
        .without_trials()
        .discover("working-tree")
        .context("Explore can't tell which candidates are adopted: the repository's definitions couldn't be read")
}

/// Whether the repository has anything in its definition directories to read:
/// a definition file, or a directory or entry that can't be listed. Only
/// their absence means it authors none; anything else is read strictly. The
/// environment file (`environment.json`) is no definition: a directory holding
/// only it authors none, so the built-in defaults never pass for adopted ones.
fn definitions_present(root: &Path) -> bool {
    crate::project::directories().iter().any(|directory| {
        let path = root.join(directory);
        match std::fs::symlink_metadata(&path) {
            Err(error) => error.kind() != std::io::ErrorKind::NotFound,
            Ok(_) => std::fs::read_dir(&path).is_err() || !crate::layout::definition_files_on_disk(root, directory).is_empty(),
        }
    })
}
