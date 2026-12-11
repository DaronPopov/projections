//! Which prepare steps install a package, as `npm install <spec>` and its kin do.

use super::{Parsed, join, program_of, repository_relative, shell::commands};
use crate::environment::Step;

/// Whether a prepare step installs, where `directory` (project-relative) resolves Node packages, a package whose
/// install spec (`@typescript/typescript6`, `typescript@6`) `accepts`: a package manager adding it (`npm install
/// <spec>`, `pnpm add <spec>`, `yarn add <spec>`, `bun add <spec>`) in that directory or one above it, after any `cd`
/// and its directory option (`--prefix`, `--dir`, `--cwd`; pnpm's `--workspace-root`). A script this can't read
/// doesn't count.
pub(in crate::explore) fn installs(step: &Step, directory: &str, accepts: impl Fn(&str) -> bool) -> bool {
    let package = repository_relative(directory);
    let Some(commands) = commands(&step.run) else {
        return false;
    };
    let mut from = join("", &step.directory);
    for command in commands {
        if command[0] == "cd" {
            from = join(&from, command.get(1).map_or("", String::as_str));
            continue;
        }
        let Some((program, args)) = program_of(&command) else {
            continue;
        };
        // Each manager's verbs that add packages, its directory options and its other options that take a value.
        let (adding, directories, valued): (&[&str], &[&str], &[&str]) = match program {
            "npm" => (&["install", "i", "add", "in"], &["--prefix", "-C"], &["--workspace", "-w"]),
            "pnpm" => (&["add", "install", "i"], &["--dir", "-C"], &["--filter", "-F"]),
            "yarn" => (&["add"], &["--cwd"], &[]),
            "bun" => (&["add", "install", "i"], &["--cwd"], &["--filter", "-F"]),
            _ => continue,
        };
        let parsed = Parsed::of(args, &[directories, valued].concat());
        let Some(((_, verb), specs)) = parsed.positional.split_first() else {
            continue;
        };
        if !adding.contains(&verb.as_str()) || !specs.iter().any(|(_, spec)| accepts(spec)) {
            continue;
        }
        let root = program == "pnpm" && parsed.flags.iter().any(|flag| flag == "--workspace-root" || flag == "-w");
        let into = match parsed.values(directories).last() {
            _ if root => String::new(),
            Some(directory) => join(&from, directory),
            None => from.clone(),
        };
        if into.is_empty() || package == into || package.starts_with(&format!("{into}/")) {
            return true;
        }
    }
    false
}
