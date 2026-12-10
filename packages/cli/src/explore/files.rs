//! Reading the repository's files during discovery, which runs on projects nobody has vetted: a read never opens
//! anything but a regular file (a FIFO or device would block), never follows a symbolic link, and holds a bounded
//! number of bytes.

use std::io::Read;
use std::path::Path;

/// The start of the regular file at `path`, at most `max` bytes, never following a symbolic link at its last
/// component: for text matched line by line, where a prefix is enough.
pub(super) fn start(path: &Path, max: u64) -> Option<String> {
    if !std::fs::symlink_metadata(path).ok()?.file_type().is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path).ok()?.take(max).read_to_end(&mut bytes).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

/// The whole of the regular `file` (relative to `project`) inside the checkout, or nothing when it is a symbolic link
/// or anything but a regular file, is reached through a linked directory that leaves the checkout, or holds more than
/// `max` bytes: for a document parsed whole, such as JSON, whose start alone wouldn't parse.
pub(super) fn whole(project: &Path, file: &str, max: u64) -> Option<String> {
    let checkout = project.canonicalize().ok()?;
    let path = project.join(file);
    let name = path.file_name()?;
    let directory = path.parent()?.canonicalize().ok()?;
    if !directory.starts_with(&checkout) {
        return None;
    }
    let path = directory.join(name);
    let metadata = std::fs::symlink_metadata(&path).ok()?;
    if !metadata.file_type().is_file() || metadata.len() > max {
        return None;
    }
    let mut bytes = Vec::new();
    // One byte past the limit tells a file that grew since its metadata was read.
    std::fs::File::open(&path).ok()?.take(max + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > max {
        return None;
    }
    String::from_utf8(bytes).ok()
}

#[cfg(test)]
mod tests {
    use super::whole;
    use std::fs;

    const MAX: u64 = 64;

    #[test]
    fn whole_reads_only_bounded_regular_files_inside_the_checkout() {
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("secret.json"), "{}").unwrap();
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join("app")).unwrap();
        fs::write(root.path().join("app/package.json"), "{}").unwrap();
        fs::write(root.path().join("large.json"), " ".repeat(MAX as usize + 1)).unwrap();
        assert_eq!(whole(root.path(), "app/package.json", MAX).as_deref(), Some("{}"));
        assert_eq!(whole(root.path(), "large.json", MAX), None);
        assert_eq!(whole(root.path(), "app", MAX), None);
        assert_eq!(whole(root.path(), "missing.json", MAX), None);
        assert_eq!(whole(root.path(), "../secret.json", MAX), None);
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            symlink(outside.path().join("secret.json"), root.path().join("linked.json")).unwrap();
            symlink(outside.path(), root.path().join("linked")).unwrap();
            symlink(root.path().join("app/package.json"), root.path().join("inner.json")).unwrap();
            assert_eq!(whole(root.path(), "linked.json", MAX), None);
            assert_eq!(whole(root.path(), "linked/secret.json", MAX), None);
            // Even a link that stays inside is skipped: Git records a link, not the file it names.
            assert_eq!(whole(root.path(), "inner.json", MAX), None);
        }
    }
}
