//! Whether the extractor can load a TypeScript compiler API for a package: in the working tree's `node_modules`, and
//! in what the last commit's manifests have each revision install.

use serde_json::{Value, json};
use std::path::Path;

use super::{json_text, package};
use crate::explore::committed::{Committed, EVERY_REVISION, Fit, Install};

/// The packages of TypeScript 7's native compiler, which has no compiler API.
const NATIVE: [&str; 2] = ["@typescript/native-preview", "@typescript/native"];

/// The TypeScript 6 compiler API's package, which the extractor reads beside TypeScript 7.
const API: &str = "@typescript/typescript6";

/// Why the extractor can't load a compiler API in `directory` (project-relative), for the working tree and for every
/// revision a sweep or comparison reads ([`committed_need`]). Each revision installs its own Node packages from its
/// lockfile, so a need the last commit's manifests have stays, with a note that every revision needs the install,
/// even when the working tree's `node_modules` meets it.
pub(in crate::explore) fn installed(project: &Path, directory: &str, committed: &Committed) -> Option<Value> {
    // A declared prepare step that installs a compiler API installs it in each revision's workspace (with --trust).
    if super::prepare::steps(project)
        .iter()
        .any(|step| super::prepare::installs(step, directory, compiler_api))
    {
        return None;
    }
    let here = installed_here(project, directory);
    let Some(mut need) = committed_need(project, directory, committed) else {
        return here;
    };
    let message = need["message"].as_str().unwrap_or_default();
    need["message"] = json!(match here {
        // Followed in the working tree but not committed: say so first, rather than ask for the install again.
        None => format!("this working tree has the install, but the last commit doesn't ({message}): {EVERY_REVISION}"),
        Some(_) => format!("{message} ({EVERY_REVISION})"),
    });
    Some(need)
}

/// Whether an install spec adds a compiler API the extractor reads: the TypeScript 6 API package, or `typescript` at an
/// explicit TypeScript 5 or 6 version (`typescript@6`, `typescript@^5.4`).
fn compiler_api(spec: &str) -> bool {
    let spec = spec.trim_matches(['\'', '"']);
    if spec == API || spec.strip_prefix(API).is_some_and(|rest| rest.starts_with('@')) {
        return true;
    }
    spec.strip_prefix("typescript@").is_some_and(|range| {
        let version = range.trim_start_matches(['^', '~', '=', 'v']);
        matches!(version.split(['.', '-']).next(), Some("5" | "6"))
    })
}

/// [`installed_here`]'s need, judged by what each revision installs for `directory` as the last commit has it
/// ([`Committed::install`]): none where neither its lockfile nor its manifests say, or a range can't tell.
fn committed_need(project: &Path, directory: &str, committed: &Committed) -> Option<Value> {
    let (low, high) = ([5, 0, 0], [7, 0, 0]);
    let installed = |package: &str| committed.install(directory, package).filter(Install::installed);
    let native = |install: &Install| NATIVE.contains(&install.package.as_str());
    let works = |install: &Install| !native(install) && matches!(install.fit(low, high), Some(Fit::Within) | None);
    let typescript = committed.install(directory, "typescript");
    let api = installed(API);
    match typescript.as_ref().filter(|install| install.installed()) {
        Some(install) if works(install) => None,
        Some(install) if !native(install) && install.fit(low, high) == Some(Fit::Below) => {
            Some(json!({"kind": "install", "message": format!(
            "the repository's TypeScript is {} in {}, and the extractor reads TypeScript 5 or 6's compiler API: upgrade it",
            install.written, install.source)}))
        }
        _ if api.as_ref().is_some_and(works) => None,
        // TypeScript 7, its native compiler alone, or an API package that is itself one of them.
        Some(_) => Some(native_need(project, directory)),
        None if api.is_some() || NATIVE.iter().any(|name| installed(name).is_some()) => Some(native_need(project, directory)),
        None => typescript.map(|missing| {
            json!({"kind": "install", "message": format!(
            "the repository's own TypeScript isn't in {}: add it, {}",
            missing.source, add_command(project, directory, "typescript"))})
        }),
    }
}

/// Why the extractor can't load a compiler API in `directory` (project-relative) of the working tree, resolving
/// packages from there as it does: the repository's own `typescript` must be TypeScript 5 or 6; TypeScript 7 (or only
/// its native compiler's package) is the native compiler, which has no compiler API, and needs the TypeScript 6 API
/// package, itself 5 or 6, beside it; and without either, nothing is installed. A version that can't be read is taken
/// as one that works.
fn installed_here(project: &Path, directory: &str) -> Option<Value> {
    let major = |manifest: &Value| {
        manifest["version"]
            .as_str()
            .and_then(|version| version.split(['.', '-']).next()?.parse::<u32>().ok())
    };
    let works = |manifest: &Value| major(manifest).is_none_or(|major| (5..=6).contains(&major));
    let typescript = package(project, directory, "typescript");
    // The TypeScript 6 API package is a compiler API by itself.
    let api = package(project, directory, API).is_some_and(|manifest| works(&manifest));
    match &typescript {
        Some(manifest) if works(manifest) => None,
        Some(manifest) if major(manifest).is_some_and(|major| major < 5) => Some(json!({"kind": "install", "message": format!(
            "the repository's TypeScript is {}, and the extractor reads TypeScript 5 or 6's compiler API: upgrade it",
            manifest["version"].as_str().unwrap_or_default())})),
        _ if api => None,
        Some(_) => Some(native_need(project, directory)),
        None if NATIVE.iter().any(|name| package(project, directory, name).is_some()) => Some(native_need(project, directory)),
        None => Some(json!({"kind": "install", "message":
            format!("the repository's own TypeScript isn't installed: run {}", install_command(project, directory))})),
    }
}

/// The need of a repository whose TypeScript in `directory` is TypeScript 7's native compiler.
fn native_need(project: &Path, directory: &str) -> Value {
    json!({"kind": "install", "message": format!(
        "the repository's TypeScript is TypeScript 7's native compiler, which has no compiler API: add the TypeScript 6 API beside it, {}",
        add_command(project, directory, API))})
}

/// The command that adds `package` as a development dependency with the repository's package manager.
fn add_command(project: &Path, directory: &str, package: &str) -> String {
    match install_command(project, directory) {
        "bun install" => format!("bun add --dev {package}"),
        "pnpm install" => format!("pnpm add --save-dev --workspace-root {package}"),
        "yarn install" => format!("yarn add --dev {package}"),
        _ => format!("npm install --save-dev {package}"),
    }
}

/// The command that installs the dependencies of `directory` (project-relative) with the package manager the
/// repository uses: for a workspace member, its workspace root's ([`workspace_root`]: a member's own stale lockfile
/// isn't what installs it); otherwise the nearest lockfile's, else the nearest `packageManager` field's, else npm's.
pub(in crate::explore) fn install_command(project: &Path, directory: &str) -> &'static str {
    workspace_root(project, directory)
        .and_then(|root| root_install(project, root))
        .or_else(|| nearest_install(project, directory))
        .unwrap_or("npm install")
}

/// The ancestor of `directory` (project-relative, `""` for the project) whose `package.json` (`workspaces`) or
/// `pnpm-workspace.yaml` lists it as a workspace member; the outermost one when several do.
fn workspace_root<'a>(project: &Path, directory: &'a str) -> Option<&'a str> {
    let ancestors: Vec<&str> = std::iter::successors(Some(directory), |path| {
        (!path.is_empty()).then(|| path.rsplit_once('/').map_or("", |(parent, _)| parent))
    })
    .skip(1)
    .collect();
    ancestors.into_iter().rev().find(|ancestor| {
        let member = directory.strip_prefix(*ancestor).unwrap_or(directory).trim_start_matches('/');
        let patterns = workspace_patterns(&project.join(ancestor));
        let matches = |pattern: &str| workspace_glob(pattern).is_some_and(|glob| glob.is_match(member));
        patterns.iter().any(|pattern| !pattern.starts_with('!') && matches(pattern))
            && !patterns.iter().any(|pattern| pattern.strip_prefix('!').is_some_and(matches))
    })
}

/// The workspace patterns of the project in `directory`: its `package.json`'s `workspaces` (a list, or
/// `{packages: […]}`), and its `pnpm-workspace.yaml`'s `packages`.
fn workspace_patterns(directory: &Path) -> Vec<String> {
    let manifest: Option<Value> = json_text(&directory.join("package.json")).and_then(|text| serde_json::from_str(&text).ok());
    let mut patterns: Vec<String> = manifest
        .iter()
        .flat_map(|manifest| {
            let workspaces = &manifest["workspaces"];
            workspaces
                .as_array()
                .or_else(|| workspaces["packages"].as_array())
                .cloned()
                .unwrap_or_default()
        })
        .filter_map(|pattern| pattern.as_str().map(str::to_owned))
        .collect();
    if let Ok(text) = std::fs::read_to_string(directory.join("pnpm-workspace.yaml"))
        && let Ok(workspace) = projections_rules_yaml::parse(&text)
    {
        patterns.extend(
            workspace.value["packages"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|pattern| pattern.as_str().map(str::to_owned)),
        );
    }
    patterns
}

/// A workspace pattern (`packages/*`, `apps/**`, `packages/{core,ui}`, `tools/[ab]*`) as a regular expression over
/// member directories; `None` for one that isn't a valid pattern.
fn workspace_glob(pattern: &str) -> Option<regex::Regex> {
    let pattern = pattern.trim_start_matches("./").trim_end_matches('/');
    let mut expression = String::from("^");
    let mut characters = pattern.chars().peekable();
    let mut braces = 0;
    while let Some(character) = characters.next() {
        match character {
            '*' if characters.peek() == Some(&'*') => {
                characters.next();
                // `**/`: any directories, or none.
                if characters.peek() == Some(&'/') {
                    characters.next();
                    expression.push_str("(?:.*/)?");
                } else {
                    expression.push_str(".*");
                }
            }
            '*' => expression.push_str("[^/]*"),
            '?' => expression.push_str("[^/]"),
            '{' => {
                braces += 1;
                expression.push_str("(?:");
            }
            '}' if braces > 0 => {
                braces -= 1;
                expression.push(')');
            }
            ',' if braces > 0 => expression.push('|'),
            '[' => {
                // A class, as written, `!` negating it.
                let mut class = String::from("[");
                if characters.peek() == Some(&'!') {
                    characters.next();
                    class.push('^');
                }
                for inner in characters.by_ref() {
                    if inner == ']' {
                        break;
                    }
                    if inner == '\\' || inner == '[' {
                        class.push('\\');
                    }
                    class.push(inner);
                }
                class.push(']');
                expression.push_str(&class);
            }
            other => expression.push_str(&regex::escape(&other.to_string())),
        }
    }
    expression.push('$');
    if braces != 0 {
        return None;
    }
    regex::Regex::new(&expression).ok()
}

/// The install command a workspace `root`'s own lockfile names, else its own `packageManager` field: nothing above it,
/// which may be another project's.
fn root_install(project: &Path, root: &str) -> Option<&'static str> {
    let folder = project.join(root);
    LOCKFILES
        .iter()
        .find(|(file, _)| folder.join(file).is_file())
        .map(|(_, command)| *command)
        .or_else(|| declared_install(&folder))
}

/// The install command the `packageManager` field of the `package.json` in `folder` names.
fn declared_install(folder: &Path) -> Option<&'static str> {
    let manifest: Value = serde_json::from_str(&json_text(&folder.join("package.json"))?).ok()?;
    let name = manifest["packageManager"].as_str()?.split('@').next()?;
    ["bun", "pnpm", "yarn", "npm"]
        .into_iter()
        .zip(["bun install", "pnpm install", "yarn install", "npm install"])
        .find(|(manager, _)| *manager == name)
        .map(|(_, command)| command)
}

/// The lockfiles that say which package manager installs a project, and its install command.
const LOCKFILES: [(&str, &str); 6] = [
    ("bun.lock", "bun install"),
    ("bun.lockb", "bun install"),
    ("pnpm-lock.yaml", "pnpm install"),
    ("yarn.lock", "yarn install"),
    ("package-lock.json", "npm ci"),
    ("npm-shrinkwrap.json", "npm ci"),
];

/// The install command the nearest lockfile to `directory` names, else the nearest `packageManager` field; `None` when
/// neither says.
fn nearest_install(project: &Path, directory: &str) -> Option<&'static str> {
    let start = project.join(directory);
    let ancestors: Vec<&Path> = start.ancestors().take_while(|ancestor| ancestor.starts_with(project)).collect();
    let locked = ancestors.iter().find_map(|ancestor| {
        LOCKFILES
            .iter()
            .find(|(file, _)| ancestor.join(file).is_file())
            .map(|(_, command)| *command)
    });
    locked.or_else(|| ancestors.iter().find_map(|ancestor| declared_install(ancestor)))
}

#[cfg(test)]
mod tests {
    use super::super::tests::{descriptor, repository};
    use super::*;

    fn proposals(root: &Path, files: &[String]) -> Vec<Value> {
        super::super::candidates(
            root,
            &descriptor(),
            files,
            files,
            &Committed::working_tree(root),
            &[],
            "**/tsconfig.json",
            1,
        )
    }

    #[test]
    fn typescript_7_needs_the_typescript_6_api() {
        let (root, files) = repository(&[
            ("package.json", r#"{"name": "app", "types": "./index.ts"}"#),
            ("tsconfig.json", "{}"),
            ("index.ts", ""),
            ("pnpm-lock.yaml", ""),
        ]);
        std::fs::write(root.path().join("node_modules/typescript/package.json"), r#"{"version": "7.0.1"}"#).unwrap();
        let needs = &proposals(root.path(), &files)[0]["needs"];
        assert_eq!(needs[0]["kind"], "install");
        assert_eq!(
            needs[0]["message"],
            "the repository's TypeScript is TypeScript 7's native compiler, which has no compiler API: add the TypeScript 6 API beside it, pnpm add --save-dev --workspace-root @typescript/typescript6"
        );
        std::fs::create_dir_all(root.path().join("node_modules/@typescript/typescript6")).unwrap();
        std::fs::write(root.path().join("node_modules/@typescript/typescript6/package.json"), "{}").unwrap();
        assert_eq!(proposals(root.path(), &files)[0]["needs"], json!([]));
        // The TypeScript 6 API package alone is a compiler API too.
        std::fs::remove_dir_all(root.path().join("node_modules/typescript")).unwrap();
        assert_eq!(proposals(root.path(), &files)[0]["needs"], json!([]));
        // As the extractor reads them: an API package that is itself TypeScript 7 isn't one, and TypeScript 4 is too old.
        std::fs::write(
            root.path().join("node_modules/@typescript/typescript6/package.json"),
            r#"{"name": "@typescript/typescript6", "version": "7.0.0"}"#,
        )
        .unwrap();
        std::fs::create_dir_all(root.path().join("node_modules/@typescript/native-preview")).unwrap();
        std::fs::write(root.path().join("node_modules/@typescript/native-preview/package.json"), "{}").unwrap();
        let needs = &proposals(root.path(), &files)[0]["needs"];
        assert!(
            needs[0]["message"].as_str().unwrap().contains("TypeScript 7's native compiler"),
            "{needs}"
        );
        std::fs::create_dir_all(root.path().join("node_modules/typescript")).unwrap();
        std::fs::write(root.path().join("node_modules/typescript/package.json"), r#"{"version": "4.9.5"}"#).unwrap();
        assert_eq!(
            proposals(root.path(), &files)[0]["needs"][0]["message"],
            "the repository's TypeScript is 4.9.5, and the extractor reads TypeScript 5 or 6's compiler API: upgrade it"
        );
    }

    #[test]
    fn a_prepare_step_that_installs_a_compiler_api_meets_the_need() {
        let (root, files) = repository(&[
            ("package.json", r#"{"name": "app", "types": "./index.ts"}"#),
            ("tsconfig.json", "{}"),
            ("index.ts", ""),
        ]);
        std::fs::write(root.path().join("node_modules/typescript/package.json"), r#"{"version": "7.0.1"}"#).unwrap();
        std::fs::create_dir_all(root.path().join(".github/projections")).unwrap();
        let environment = |run: &str, directory: &str| {
            std::fs::write(
                root.path().join(".github/projections/environment.json"),
                format!(
                    r#"{{"format": "projections.environment", "version": 0, "prepare": [{{"id": "api", "run": {run}, "key": ["package-lock.json"], "directory": "{directory}"}}]}}"#
                ),
            )
            .unwrap();
        };
        for (run, directory, met) in [
            (r#"["npm", "install", "--no-save", "@typescript/typescript6"]"#, "", true),
            (r#"["pnpm", "add", "-D", "-w", "@typescript/typescript6@^6.0.2"]"#, "", true),
            (r#"["sh", "-c", "npm ci && npm install --no-save typescript@6"]"#, "", true),
            (r#"["npm", "ci"]"#, "", false),
            (r#"["npm", "install", "--no-save", "typescript"]"#, "", false),
            (r#"["npm", "install", "--no-save", "@typescript/typescript6"]"#, "elsewhere", false),
        ] {
            environment(run, directory);
            let needs = &proposals(root.path(), &files)[0]["needs"];
            assert_eq!(needs.as_array().unwrap().is_empty(), met, "{run} in {directory:?}: {needs}");
        }
    }

    #[test]
    fn an_install_only_the_working_tree_has_is_still_needed_by_every_revision() {
        // The working tree added the TypeScript 6 API beside TypeScript 7, and installed both; the last commit
        // declares TypeScript 7 alone, through the workspace's catalog, so every revision installs no compiler API.
        let (root, files) = repository(&[
            (
                "package.json",
                r#"{"name": "app", "types": "./index.ts", "devDependencies": {"typescript": "catalog:", "@typescript/typescript6": "^6.0.2"}}"#,
            ),
            ("pnpm-workspace.yaml", "catalog:\n  typescript: ^7.0.1\n"),
            ("tsconfig.json", "{}"),
            ("index.ts", ""),
            ("pnpm-lock.yaml", ""),
        ]);
        std::fs::write(root.path().join("node_modules/typescript/package.json"), r#"{"version": "7.0.1"}"#).unwrap();
        std::fs::create_dir_all(root.path().join("node_modules/@typescript/typescript6")).unwrap();
        std::fs::write(
            root.path().join("node_modules/@typescript/typescript6/package.json"),
            r#"{"version": "6.0.2"}"#,
        )
        .unwrap();
        let commit = tempfile::tempdir().unwrap();
        std::fs::write(
            commit.path().join("package.json"),
            r#"{"name": "app", "types": "./index.ts", "devDependencies": {"typescript": "catalog:"}}"#,
        )
        .unwrap();
        std::fs::write(commit.path().join("pnpm-workspace.yaml"), "catalog:\n  typescript: ^7.0.1\n").unwrap();
        let propose = |committed: &Path| {
            super::super::candidates(
                root.path(),
                &descriptor(),
                &files,
                &files,
                &Committed::working_tree(committed),
                &[],
                "**/tsconfig.json",
                1,
            )
        };
        let native = "the repository's TypeScript is TypeScript 7's native compiler, which has no compiler API: add the TypeScript 6 API beside it, pnpm add --save-dev --workspace-root @typescript/typescript6";
        assert_eq!(
            propose(commit.path())[0]["needs"],
            json!([{"kind": "install", "message": format!("this working tree has the install, but the last commit doesn't ({native}): {EVERY_REVISION}")}])
        );
        // Without it in the working tree either, the need says every revision needs it too.
        std::fs::remove_dir_all(root.path().join("node_modules/@typescript")).unwrap();
        assert_eq!(
            propose(commit.path())[0]["needs"],
            json!([{"kind": "install", "message": format!("{native} ({EVERY_REVISION})")}])
        );
        // Once committed, every revision from then on installs it: the working tree's install is all that's left.
        assert_eq!(propose(root.path())[0]["needs"], json!([{"kind": "install", "message": native}]));
        // A commit declaring TypeScript 5, or no TypeScript at all, adds nothing to what the working tree needs.
        std::fs::write(
            commit.path().join("package.json"),
            r#"{"devDependencies": {"typescript": "~5.9.3"}}"#,
        )
        .unwrap();
        assert_eq!(propose(commit.path())[0]["needs"], json!([{"kind": "install", "message": native}]));
        std::fs::write(commit.path().join("package.json"), "{}").unwrap();
        assert_eq!(propose(commit.path())[0]["needs"], json!([{"kind": "install", "message": native}]));
    }

    #[test]
    fn an_api_package_that_is_the_native_compiler_at_the_last_commit_is_still_needed() {
        // The last commit declares only the API package, aliased to the native compiler; the working tree has the
        // real API installed in its place.
        let (root, files) = repository(&[
            (
                "package.json",
                r#"{"name": "app", "types": "./index.ts", "devDependencies": {"@typescript/typescript6": "^6.0.2"}}"#,
            ),
            ("tsconfig.json", "{}"),
            ("index.ts", ""),
        ]);
        std::fs::remove_dir_all(root.path().join("node_modules/typescript")).unwrap();
        std::fs::create_dir_all(root.path().join("node_modules/@typescript/typescript6")).unwrap();
        std::fs::write(
            root.path().join("node_modules/@typescript/typescript6/package.json"),
            r#"{"version": "6.0.2"}"#,
        )
        .unwrap();
        assert_eq!(proposals(root.path(), &files)[0]["needs"], json!([]));
        let commit = tempfile::tempdir().unwrap();
        std::fs::write(
            commit.path().join("package.json"),
            r#"{"devDependencies": {"@typescript/typescript6": "npm:@typescript/native-preview@^7"}}"#,
        )
        .unwrap();
        let found = super::super::candidates(
            root.path(),
            &descriptor(),
            &files,
            &files,
            &Committed::working_tree(commit.path()),
            &[],
            "**/tsconfig.json",
            1,
        );
        let message = found[0]["needs"][0]["message"].as_str().unwrap();
        assert!(
            message.starts_with("this working tree has the install, but the last commit doesn't (the repository's TypeScript is TypeScript 7's native compiler"),
            "{message}"
        );
    }
}
