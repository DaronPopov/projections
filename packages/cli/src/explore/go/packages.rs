//! A Go module's packages, from its sources' package clauses, and which of them other modules can import: those that
//! are neither commands (`package main`) nor internal (with an `internal` element in their import path, which only the
//! tree above it may import). These are the packages `go-public-api` reads.

use std::path::Path;

/// What a package is, to the modules that would import it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Kind {
    /// A command, `package main`, which nothing imports.
    Command,
    /// A package with an `internal` element in its import path, which only the tree above that element may import.
    Internal,
    /// A package other modules may import.
    Importable,
}

/// One package: its directory, relative to the project (`""` for the project's own), its import path (its directory
/// within the module when the module's path can't be read), what it is, and the doc comments of its sources.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Package {
    pub directory: String,
    pub import: String,
    pub kind: Kind,
    pub docs: Vec<String>,
}

/// A module's packages ([`Packages::read`]).
#[derive(Clone, Debug, Default)]
pub(super) struct Packages(Vec<Package>);

impl Packages {
    /// The packages of the module in the directory `module` (`""` for the root) of the project at `project`, from its
    /// Go `files` (each project's files, so those of other languages are passed over). `modules` are the
    /// directories of every module below the root, whose files belong to them rather than to a module above.
    ///
    /// Build constraints aren't evaluated, so a directory is a command only when every source the build doesn't
    /// always ignore says `package main`: one that a constraint such as `//go:build generate` keeps out of the
    /// default build mustn't hide the library beside it. Whether a package is internal is decided by its import path,
    /// the module's path (from its `go.mod`) and the directory within it, as the extractor decides it.
    pub fn read(project: &Path, files: &[String], module: &str, modules: &[&str]) -> Self {
        let manifest = project.join(module).join("go.mod");
        let path = std::fs::read_to_string(manifest)
            .ok()
            .and_then(|text| super::modfile::module_path(&text));
        // Each directory, with its import path, the package names its sources declare and its doc comment.
        let mut directories: Vec<(&str, String, Vec<String>, Vec<String>)> = Vec::new();
        for (file, relative) in files
            .iter()
            .filter_map(|file| source(file, module, modules).map(|relative| (file, relative)))
        {
            let Ok(text) = std::fs::read_to_string(project.join(file)) else {
                continue;
            };
            let Some(name) = package(&text) else {
                continue;
            };
            let doc = super::doc::doc_comment(&text);
            let directory = file.rsplit_once('/').map_or("", |(directory, _)| directory);
            match directories.iter_mut().find(|(known, ..)| *known == directory) {
                Some((_, _, names, docs)) => {
                    names.push(name);
                    docs.extend(doc);
                }
                None => {
                    let within = relative.rsplit_once('/').map_or("", |(directory, _)| directory);
                    let import = [path.as_deref().unwrap_or_default(), within]
                        .into_iter()
                        .filter(|part| !part.is_empty())
                        .collect::<Vec<_>>()
                        .join("/");
                    directories.push((directory, import, vec![name], doc.into_iter().collect()));
                }
            }
        }
        Self(
            directories
                .into_iter()
                .map(|(directory, import, names, docs)| Package {
                    directory: directory.to_owned(),
                    kind: kind(&import, &names),
                    import,
                    docs,
                })
                .collect(),
        )
    }

    /// Whether the module is a program rather than a library: its own package is a command, or none of its packages
    /// is importable (only commands, such as `cmd/` ones, and internal packages).
    pub fn program(&self, module: &str) -> bool {
        self.0
            .iter()
            .any(|package| package.directory == module && package.kind == Kind::Command)
            || !self.importable()
    }

    /// Whether any of the module's packages is one other modules can import.
    pub fn importable(&self) -> bool {
        self.0.iter().any(|package| package.kind == Kind::Importable)
    }

    /// The packages other modules can import.
    pub fn importable_packages(&self) -> impl Iterator<Item = &Package> {
        self.0.iter().filter(|package| package.kind == Kind::Importable)
    }
}

/// Whether `file` is a Go source, its tests included, of a module other than the one in `module`: the module that
/// owns it (the nearest at or above it among the `modules` below the root, else the root module when `rooted`) is
/// another, and the Go tool reads it for that module ([`source`], with [`Tests::Included`]). A file no module's build
/// or tests read, an ignored one of the module itself (`_scripts/gen.go`) included, is none.
pub(super) fn elsewhere(file: &str, module: &str, modules: &[&str], rooted: bool) -> bool {
    let owner = modules
        .iter()
        .copied()
        .filter(|candidate| file.starts_with(&format!("{candidate}/")))
        .max_by_key(|candidate| candidate.len())
        .or(rooted.then_some(""));
    owner.is_some_and(|owner| owner != module && source_of(file, owner, modules, Tests::Included).is_some())
}

/// Whether a module's test files (`_test.go`) count among its sources: not for its packages, which are what its build
/// compiles, but for what it imports, as its tests use a package as much as its code does.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Tests {
    Excluded,
    Included,
}

/// The path within `module` of `file`, when it is one of that module's Go sources the build reads ([`source_of`],
/// without tests).
pub(super) fn source<'a>(file: &'a str, module: &str, modules: &[&str]) -> Option<&'a str> {
    source_of(file, module, modules, Tests::Excluded)
}

/// The path within `module` of `file`, when it is one of that module's Go sources the Go tool reads: a `.go` file, a
/// test only when `tests` includes them, in no directory the Go tool skips ([`skipped`]), with a name the Go tool
/// doesn't ignore (one starting with `_` or `.`), and not in another of the `modules` below it.
fn source_of<'a>(file: &'a str, module: &str, modules: &[&str], tests: Tests) -> Option<&'a str> {
    let relative = if module.is_empty() {
        file
    } else {
        file.strip_prefix(module)?.strip_prefix('/')?
    };
    let (directory, name) = relative.rsplit_once('/').unwrap_or(("", relative));
    let below = |other: &&&str| **other != module && (module.is_empty() || other.starts_with(&format!("{module}/")));
    (name.ends_with(".go")
        && (tests == Tests::Included || !name.ends_with("_test.go"))
        && !name.starts_with(['_', '.'])
        && !skipped(directory)
        && !modules.iter().filter(below).any(|other| file.starts_with(&format!("{other}/"))))
    .then_some(relative)
}

/// Whether the Go tool skips `directory` (within a module) when it matches `./...`: one at or below a directory
/// named `testdata` or `vendor`, or whose name starts with `_` or `.`.
fn skipped(directory: &str) -> bool {
    directory
        .split('/')
        .any(|segment| segment == "testdata" || segment == "vendor" || segment.starts_with(['_', '.']))
}

/// What the package whose sources in one directory declare `names`, at the import path `import`, is: a command when
/// they all say `main`, else internal when any segment of its import path is `internal` (which the Go tool lets only
/// the tree above that segment import, and the extractor leaves out), else importable.
fn kind(import: &str, names: &[String]) -> Kind {
    if names.iter().all(|name| name == "main") {
        Kind::Command
    } else if import.split('/').any(|segment| segment == "internal") {
        Kind::Internal
    } else {
        Kind::Importable
    }
}

/// The package a Go source file declares, after any comments; `None` for one the build always ignores (a constraint of
/// `ignore` alone, as a generator's `package main` beside a library has).
fn package(text: &str) -> Option<String> {
    // Go accepts a byte order mark at the start of a file.
    let mut rest = text.strip_prefix('\u{feff}').unwrap_or(text);
    loop {
        rest = rest.trim_start();
        if let Some(comment) = rest.strip_prefix("//") {
            let (line, next) = comment.split_once('\n').unwrap_or((comment, ""));
            let constraint = line.strip_prefix("go:build").or_else(|| line.trim_start().strip_prefix("+build"));
            if constraint.is_some_and(|expression| expression.trim() == "ignore") {
                return None;
            }
            rest = next;
        } else if let Some(comment) = rest.strip_prefix("/*") {
            rest = comment.split_once("*/").map_or("", |(_, next)| next);
        } else {
            break;
        }
    }
    let after = rest.strip_prefix("package")?;
    // The keyword ends at whitespace or a comment, which may stand between it and the name, newlines included.
    let name = skip_space_and_comments(after);
    if name.len() == after.len() {
        return None;
    }
    let end = name
        .find(|character: char| !(character.is_alphanumeric() || character == '_'))
        .unwrap_or(name.len());
    Some(name[..end].to_owned()).filter(|name| !name.is_empty())
}

/// `text` after any whitespace and comments at its start.
fn skip_space_and_comments(text: &str) -> &str {
    let mut rest = text;
    loop {
        rest = rest.trim_start();
        if let Some(comment) = rest.strip_prefix("//") {
            rest = comment.split_once('\n').map_or("", |(_, next)| next);
        } else if let Some(comment) = rest.strip_prefix("/*") {
            rest = comment.split_once("*/").map_or("", |(_, next)| next);
        } else {
            return rest;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(files: &[(&str, &str)]) -> (tempfile::TempDir, Vec<String>) {
        let root = tempfile::tempdir().unwrap();
        for (path, text) in files {
            let path = root.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        (root, files.iter().map(|(path, _)| (*path).to_owned()).collect())
    }

    fn program(project: &Path, files: &[String], nested: &[&str]) -> bool {
        Packages::read(project, files, "", nested).program("")
    }

    #[test]
    fn packages_are_commands_internal_or_importable() {
        let (root, files) = project(&[
            ("main.go", "package main\n"),
            ("api/types.go", "package api\n"),
            ("api/types_test.go", "package api_test\n"),
            ("server/internal/store/store.go", "package store\n"),
            ("internal/x.go", "package x\n"),
            ("cmd/tool/main.go", "// Command tool.\npackage main\n"),
            ("README.md", "package readme\n"),
        ]);
        let found = Packages::read(root.path(), &files, "", &[]).0;
        let kinds: Vec<(&str, Kind)> = found.iter().map(|package| (package.directory.as_str(), package.kind)).collect();
        assert_eq!(
            kinds,
            [
                ("", Kind::Command),
                ("api", Kind::Importable),
                ("server/internal/store", Kind::Internal),
                ("internal", Kind::Internal),
                ("cmd/tool", Kind::Command),
            ]
        );
    }

    #[test]
    fn a_module_below_the_root_has_its_own_packages() {
        let (root, files) = project(&[
            ("go.mod", "module example.com/app\n"),
            ("main.go", "package main\n"),
            ("tools/go.mod", "module example.com/app/tools\n"),
            ("tools/main.go", "package main\n"),
            ("tools/lint/go.mod", "module example.com/app/tools/lint\n"),
            ("tools/lint/lint.go", "package lint\n"),
            // Its module path is internal, so its packages are too, whatever their directories within it.
            ("internal/tools/go.mod", "module example.com/app/internal/tools\n"),
            ("internal/tools/gen/gen.go", "package gen\n"),
            // A directory inside `internal/` that is its own module, with a path that isn't, is importable.
            ("internal/sdk/go.mod", "module example.com/sdk\n"),
            ("internal/sdk/sdk.go", "package sdk\n"),
        ]);
        let modules = ["tools", "tools/lint", "internal/tools", "internal/sdk"];
        let read = |module| Packages::read(root.path(), &files, module, &modules);
        assert!(!read("").importable());
        assert!(!read("tools").importable(), "the lint module's package is its own");
        assert!(read("tools/lint").importable());
        assert!(!read("internal/tools").importable());
        assert!(read("internal/sdk").importable());
        assert!(read("tools").program("tools"));
    }

    #[test]
    fn a_directory_is_a_command_only_when_all_its_sources_say_main() {
        // A generator kept out of the default build by its constraint doesn't hide the library beside it.
        let (root, files) = project(&[
            ("a_generate.go", "//go:build generate\n\npackage main\n"),
            ("lib.go", "//go:build !generate\n\npackage lib\n"),
            ("cmd/tool/main.go", "package main\n"),
            ("cmd/tool/flags.go", "package main\n"),
        ]);
        let found = Packages::read(root.path(), &files, "", &[]);
        let kinds: Vec<Kind> = found.0.iter().map(|package| package.kind).collect();
        assert_eq!(kinds, [Kind::Importable, Kind::Command]);
        assert!(!found.program(""));
    }

    #[test]
    fn the_go_tool_skips_test_data_vendored_and_hidden_directories() {
        let (root, files) = project(&[
            ("cmd/app/main.go", "package main\n"),
            ("cmd/app/testdata/golden.go", "package golden\n"),
            ("vendor/example.com/lib/lib.go", "package lib\n"),
            ("_examples/basic/basic.go", "package basic\n"),
            (".github/scripts/check.go", "package scripts\n"),
        ]);
        let found = Packages::read(root.path(), &files, "", &[]);
        assert_eq!(found.0.len(), 1, "{found:?}");
        assert!(!found.importable());
    }

    #[test]
    fn a_root_package_main_or_only_commands_is_a_program() {
        let (root, files) = project(&[
            ("main.go", "// Command server.\npackage main\n"),
            ("pkg/util/util.go", "package util\n"),
        ]);
        assert!(program(root.path(), &files, &[]));
        let (root, files) = project(&[("cmd/a/main.go", "package main\n"), ("internal/store/store.go", "package store\n")]);
        assert!(program(root.path(), &files, &[]));
        // Files the Go tool ignores don't count.
        let (root, files) = project(&[
            ("lib.go", "package lib\n"),
            ("_generate.go", "package main\n"),
            (".x.go", "package main\n"),
        ]);
        assert!(!program(root.path(), &files, &[]));
        // A package under cmd/ that isn't a command is importable.
        let (root, files) = project(&[("cmd/a/main.go", "package main\n"), ("cmd/shared/shared.go", "package shared\n")]);
        assert!(!program(root.path(), &files, &[]));
        // A library's packages in a module below the root are that module's.
        let (root, files) = project(&[("cmd/a/main.go", "package main\n"), ("pkg/util/util.go", "package util\n")]);
        assert!(!program(root.path(), &files, &[]));
        assert!(program(root.path(), &files, &["pkg"]));
    }

    #[test]
    fn the_package_clause_follows_comments() {
        assert_eq!(package("package\tlib\n").as_deref(), Some("lib"));
        assert_eq!(package("/*\npackage main\n*/\npackage lib // a library\n").as_deref(), Some("lib"));
        assert_eq!(
            package("// Copyright\n\n//go:build linux\n\npackage lib;\n").as_deref(),
            Some("lib")
        );
        assert_eq!(package("//go:build ignore\n\npackage main\n"), None);
        assert_eq!(package("// +build ignore\n\npackage main\n"), None);
        assert_eq!(package("//go:build !ignore\npackage main\n").as_deref(), Some("main"));
        // A constraint that `ignore` is only one operand of may include the file.
        assert_eq!(package("//go:build linux || ignore\npackage lib\n").as_deref(), Some("lib"));
        assert_eq!(package("// +build linux ignore\npackage lib\n").as_deref(), Some("lib"));
        assert_eq!(package("packages main\n"), None);
        // Go's scanner reads these too: a byte order mark, and whitespace or comments between the keyword and the name.
        assert_eq!(package("\u{feff}package lib\n").as_deref(), Some("lib"));
        assert_eq!(package("package\nlib\n").as_deref(), Some("lib"));
        assert_eq!(package("package /* the library */ lib\n").as_deref(), Some("lib"));
        assert_eq!(package("package/* the library */lib\n").as_deref(), Some("lib"));
        assert_eq!(package("package // the library\n\tlib\n").as_deref(), Some("lib"));
    }
}
