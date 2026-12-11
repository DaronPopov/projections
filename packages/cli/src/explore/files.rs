//! Reading the repository's files during discovery, which runs on projects nobody has vetted: a read never opens
//! anything but a regular file (a FIFO or device would block), never follows a symbolic link, and holds a bounded
//! number of bytes. Each check is made on the opened handle, not on a path looked up again, so a file swapped for a
//! link or a FIFO after it was matched is still refused.

use std::ffi::OsStr;
use std::io::Read;
use std::path::{Component, Path};

/// The start of the regular file at `path`, at most `max` bytes, never following a symbolic link at its last
/// component: for text matched line by line, where a prefix is enough.
pub(super) fn start(path: &Path, max: u64) -> Option<String> {
    let file = open::file(path)?;
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(max).read_to_end(&mut bytes).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

/// The whole of the regular `file` (relative to `project`) inside the checkout, or nothing when it or any directory
/// on the way to it is a symbolic link, it is anything but a regular file, its path climbs out of the checkout, or it
/// holds more than `max` bytes: for a document parsed whole, such as JSON, whose start alone wouldn't parse.
pub(super) fn whole(project: &Path, file: &str, max: u64) -> Option<String> {
    let file = open::inside(&project.canonicalize().ok()?, &names(Path::new(file))?)?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || metadata.len() > max {
        return None;
    }
    let mut bytes = Vec::new();
    // One byte past the limit tells a file that grew since its metadata was read.
    file.take(max + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > max {
        return None;
    }
    String::from_utf8(bytes).ok()
}

/// The names a checkout-relative path walks through, or nothing when it is empty, rooted or climbs to a parent.
fn names(relative: &Path) -> Option<Vec<&OsStr>> {
    let names = relative
        .components()
        .filter(|component| *component != Component::CurDir)
        .map(|component| match component {
            Component::Normal(name) => Some(name),
            _ => None,
        })
        .collect::<Option<Vec<_>>>()?;
    (!names.is_empty()).then_some(names)
}

/// Each directory is opened relative to the one before it, refusing a link, so nothing swapped in after the walk
/// began can lead it out of the checkout; the file is opened without blocking, so a FIFO can't stall discovery.
#[cfg(unix)]
mod open {
    use std::ffi::{CString, OsStr};
    use std::fs::File;
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::OpenOptionsExt;
    use std::path::Path;

    const DIRECTORY: libc::c_int = libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC;
    const FILE: libc::c_int = libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC;

    pub(super) fn file(path: &Path) -> Option<File> {
        std::fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(path)
            .ok()
    }

    fn at(parent: Option<&File>, name: &OsStr, flags: libc::c_int) -> Option<File> {
        let name = CString::new(name.as_bytes()).ok()?;
        let parent = parent.map_or(libc::AT_FDCWD, AsRawFd::as_raw_fd);
        // SAFETY: `name` is NUL-terminated and outlives the call, and `parent` is open or `AT_FDCWD`.
        let descriptor = unsafe { libc::openat(parent, name.as_ptr(), flags) };
        // SAFETY: the descriptor was just opened and nothing else owns it.
        (descriptor >= 0).then(|| unsafe { File::from_raw_fd(descriptor) })
    }

    pub(super) fn inside(checkout: &Path, names: &[&OsStr]) -> Option<File> {
        let (name, directories) = names.split_last()?;
        let mut directory = at(None, checkout.as_os_str(), DIRECTORY)?;
        for each in directories {
            directory = at(Some(&directory), each, DIRECTORY)?;
        }
        at(Some(&directory), name, FILE)
    }
}

/// Windows has no `openat`: each directory on the way is opened as itself rather than what a link or junction names,
/// refused when it is one, and held without delete sharing so it can't be renamed or replaced while the walk goes on.
#[cfg(windows)]
mod open {
    use std::ffi::OsStr;
    use std::fs::{File, OpenOptions};
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use std::path::Path;
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, FILE_SHARE_WRITE,
    };

    fn handle(path: &Path, directory: bool) -> Option<File> {
        let flags = if directory { FILE_FLAG_BACKUP_SEMANTICS } else { 0 };
        let file = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | flags)
            .open(path)
            .ok()?;
        let metadata = file.metadata().ok()?;
        (metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0 && metadata.is_dir() == directory).then_some(file)
    }

    pub(super) fn file(path: &Path) -> Option<File> {
        handle(path, false)
    }

    pub(super) fn inside(checkout: &Path, names: &[&OsStr]) -> Option<File> {
        let (name, directories) = names.split_last()?;
        let mut path = checkout.to_path_buf();
        let mut held = vec![handle(&path, true)?];
        for each in directories {
            path.push(each);
            held.push(handle(&path, true)?);
        }
        handle(&path.join(name), false)
    }
}

#[cfg(not(any(unix, windows)))]
mod open {
    use std::ffi::OsStr;
    use std::fs::File;
    use std::path::Path;

    pub(super) fn file(_: &Path) -> Option<File> {
        None
    }

    pub(super) fn inside(_: &Path, _: &[&OsStr]) -> Option<File> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::{start, whole};
    use std::fs;

    const MAX: u64 = 64;

    #[test]
    fn whole_reads_only_bounded_regular_files_inside_the_checkout() {
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("secret.json"), "{}").unwrap();
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join("app")).unwrap();
        fs::write(root.path().join("app/package.json"), "{}").unwrap();
        let limit = " ".repeat(MAX as usize);
        fs::write(root.path().join("limit.json"), &limit).unwrap();
        fs::write(root.path().join("large.json"), " ".repeat(MAX as usize + 1)).unwrap();
        assert_eq!(whole(root.path(), "app/package.json", MAX).as_deref(), Some("{}"));
        assert_eq!(whole(root.path(), "./app/package.json", MAX).as_deref(), Some("{}"));
        assert_eq!(whole(root.path(), "limit.json", MAX), Some(limit));
        assert_eq!(whole(root.path(), "large.json", MAX), None);
        assert_eq!(whole(root.path(), "app", MAX), None);
        assert_eq!(whole(root.path(), "", MAX), None);
        assert_eq!(whole(root.path(), "missing.json", MAX), None);
        assert_eq!(whole(root.path(), "../secret.json", MAX), None);
        assert_eq!(whole(root.path(), "app/../app/package.json", MAX), None);
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            symlink(outside.path().join("secret.json"), root.path().join("linked.json")).unwrap();
            symlink(outside.path(), root.path().join("linked")).unwrap();
            symlink(root.path().join("app/package.json"), root.path().join("inner.json")).unwrap();
            symlink(root.path().join("app"), root.path().join("alias")).unwrap();
            assert_eq!(whole(root.path(), "linked.json", MAX), None);
            assert_eq!(whole(root.path(), "linked/secret.json", MAX), None);
            // Even a link that stays inside is skipped: Git records a link, not the file or directory it names.
            assert_eq!(whole(root.path(), "inner.json", MAX), None);
            assert_eq!(whole(root.path(), "alias/package.json", MAX), None);
        }
    }

    #[cfg(unix)]
    #[test]
    fn no_read_blocks_on_or_returns_a_fifo() {
        let root = tempfile::tempdir().unwrap();
        let fifo = root.path().join("pipe.json");
        let path = std::ffi::CString::new(fifo.to_str().unwrap()).unwrap();
        // SAFETY: `path` is NUL-terminated and outlives the call.
        assert_eq!(unsafe { libc::mkfifo(path.as_ptr(), 0o600) }, 0);
        // With no writer, opening the FIFO to read would block forever unless it is opened without blocking.
        assert_eq!(whole(root.path(), "pipe.json", MAX), None);
        assert_eq!(start(&fifo, MAX), None);
    }
}
