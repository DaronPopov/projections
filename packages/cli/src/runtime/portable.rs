//! Refusing extractions that name a host directory.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result, ensure};
use serde_json::Value;

use super::Runner;

impl Runner {
    /// Fails when `extraction` names one of this run's host directories: the
    /// examined revision's, the definition's, the checkout dependencies are
    /// borrowed from, or the repository's (as given and canonical). The same
    /// set applies whatever the command and the definition revision, so `show`,
    /// `compare` and `check` accept or refuse one extraction alike; a path that
    /// escapes the root (`../../Users/…`) names one too.
    pub(super) fn ensure_portable<'p>(&self, extraction: &Value, roots: impl IntoIterator<Item = &'p Path>) -> Result<()> {
        if self.isolation.is_some() {
            ensure!(
                !names_directory(extraction, "/repository", false),
                "Extractor emitted a host directory (/repository); extractions use repository-relative paths"
            );
            return Ok(());
        }
        let mut paths: Vec<PathBuf> = roots.into_iter().map(Path::to_path_buf).collect();
        paths.push(self.repo.clone());
        paths.extend(self.repository_root().ok());
        let canonical: Vec<PathBuf> = paths
            .iter()
            .filter_map(|path| projections_extractor_sdk::canonical(path).ok())
            .collect();
        paths.extend(canonical);
        for path in paths {
            let root = path.to_str().context("NonUTF8 revision root")?;
            // The filesystem root (`/`) is a prefix of every path, never a leak.
            if Path::new(root).parent().is_none() {
                continue;
            }
            ensure!(
                !names_directory(extraction, root, cfg!(windows)),
                "Extractor emitted a host directory ({root}); extractions use repository-relative paths"
            );
        }
        Ok(())
    }
}

/// Whether a string in `extraction`, key or value, names `root`: as written or
/// percent-decoded (a `file:` or `jar:file:` URL's spelling) and, for a
/// Windows path, with either separator in any case and in its verbatim
/// (`\\?\C:\…`, `\\?\UNC\server\…`) form. A sibling whose name only begins
/// with the root's last name (`/tmp/repo2` beside `/tmp/repo`) isn't the root.
fn names_directory(extraction: &Value, root: &str, windows: bool) -> bool {
    let fold = |text: &str| {
        if windows {
            text.replace('\\', "/").to_lowercase().replace("//?/unc/", "//").replace("//?/", "")
        } else {
            text.to_owned()
        }
    };
    let root = fold(root);
    let names = |text: &str| {
        contains_directory(&fold(text), &root) || (text.contains('%') && contains_directory(&fold(&percent_decoded(text)), &root))
    };
    let mut pending = vec![extraction];
    while let Some(value) = pending.pop() {
        match value {
            Value::String(text) if names(text) => return true,
            Value::Array(items) => pending.extend(items),
            Value::Object(fields) => {
                if fields.keys().any(|key| names(key)) {
                    return true;
                }
                pending.extend(fields.values());
            }
            _ => {}
        }
    }
    false
}

/// Whether `text` contains `root` anywhere it isn't the start of a longer
/// name. An occurrence counts unless the next character could continue the
/// root's last name (a letter, digit, `-`, `_` or `~`, or a `.` before one),
/// so a separator, a URL delimiter, a quote, punctuation that ends a sentence
/// or the end of the text all count. When in doubt it counts: refusing a
/// sibling's path is safer than letting the root through.
fn contains_directory(text: &str, root: &str) -> bool {
    if root.ends_with('/') {
        return text.contains(root);
    }
    let continues_name = |character: char| character.is_alphanumeric() || matches!(character, '-' | '_' | '~');
    let mut from = 0;
    while let Some(offset) = text[from..].find(root) {
        let start = from + offset;
        let mut after = text[start + root.len()..].chars();
        let ends = match after.next() {
            Some('.') => !after.next().is_some_and(continues_name),
            Some(next) => !continues_name(next),
            None => true,
        };
        if ends {
            return true;
        }
        from = start + text[start..].chars().next().map_or(1, char::len_utf8);
    }
    false
}

/// `text` with its `%XX` escapes decoded; a malformed escape stays as written.
fn percent_decoded(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        let escaped = (bytes[index] == b'%')
            .then(|| bytes.get(index + 1..index + 3))
            .flatten()
            .filter(|hex| hex.iter().all(u8::is_ascii_hexdigit))
            .and_then(|hex| u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok());
        match escaped {
            Some(byte) => {
                decoded.push(byte);
                index += 3;
            }
            None => {
                decoded.push(bytes[index]);
                index += 1;
            }
        }
    }
    String::from_utf8_lossy(&decoded).into_owned()
}

#[cfg(test)]
mod tests;
