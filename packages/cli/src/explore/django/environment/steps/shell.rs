//! What the commands before an installer have done: the environment they activated, the variables they exported, the
//! environments they created and how Poetry is configured.

use super::effects::{activated, creates, deactivates, exported};
use super::{program, tidy};
use std::collections::{BTreeMap, BTreeSet};

/// Variables that move where an installer installs. A step that sets or names one other than as [`super::venv`] reads
/// it (an installer's own `NAME=value`, or `export` or `set` before it, for the three it understands) installs where
/// explore can't tell, as does one passed in from outside.
pub(super) const REDIRECTS: [&str; 14] = [
    "UV_PROJECT_ENVIRONMENT",
    "UV_PYTHON",
    "UV_SYSTEM_PYTHON",
    "VIRTUAL_ENV",
    "CONDA_PREFIX",
    "POETRY_VIRTUALENVS_IN_PROJECT",
    "POETRY_VIRTUALENVS_CREATE",
    "PIPENV_VENV_IN_PROJECT",
    "PIPENV_CUSTOM_VENV_NAME",
    "PIPENV_IGNORE_VIRTUALENVS",
    "PIP_TARGET",
    "PIP_PREFIX",
    "PIP_USER",
    "PIP_ROOT",
];

/// What a step's commands have done so far, as an installer after them sees it.
#[derive(Default)]
pub(super) struct Shell<'a> {
    /// The variables `export` or `set` assigned, by name (in capitals for a `cmd` script, whose names ignore case).
    pub(super) exported: BTreeMap<String, &'a str>,
    /// The virtual environment `activate` entered.
    pub(super) active: Option<String>,
    /// The virtual environments created (`-m venv`, `virtualenv`, `uv venv`).
    pub(super) created: BTreeSet<String>,
    /// Whether `poetry config virtualenvs.in-project true` ran.
    pub(super) poetry_in_project: bool,
}

impl<'a> Shell<'a> {
    /// Follows a command an installer may come after: the environment it activates, the variables it exports, the
    /// environment it creates and Poetry's in-project setting. None when it sets or names a variable that redirects
    /// installers other than as [`super::venv`] reads it, or changes Poetry's environments otherwise.
    pub(super) fn follow(&mut self, command: &'a [String], cmd: bool) -> Option<()> {
        if let Some(directory) = activated(command, cmd) {
            self.active = Some(tidy(&directory));
            return Some(());
        }
        if deactivates(command, cmd) {
            self.active = None;
            return Some(());
        }
        if let Some(assignments) = exported(command, cmd) {
            for (name, value) in assignments {
                let name = if cmd { name.to_ascii_uppercase() } else { name.to_owned() };
                // Only the variables an installer's destination is read from may be set; anything else redirects it.
                if REDIRECTS.contains(&name.as_str()) && !understood(&name) {
                    return None;
                }
                self.exported.insert(name, value);
            }
            return Some(());
        }
        // A shell variable that isn't exported reaches no installer, unless it is one that redirects them.
        let Some((program, arguments)) = program(command) else {
            return (!command.iter().any(|word| names_redirect(word))).then_some(());
        };
        let assignments = &command[..command.len() - arguments.len() - 1];
        if !redirects_understood(&program, arguments, assignments) {
            return None;
        }
        if let Some(created) = creates(&program, arguments) {
            self.created.insert(tidy(&created));
        }
        if program == "poetry" && positional(arguments).first() == Some(&"config") {
            // Settings for another directory's project may not be this one's.
            if has_option(arguments, &["--directory", "-C", "--project", "-P"]) {
                return None;
            }
            match positional(arguments).as_slice() {
                ["config", "virtualenvs.in-project", "true"] if !arguments.iter().any(|word| word == "--unset") => {
                    self.poetry_in_project = true;
                }
                ["config", key, ..] if key.starts_with("virtualenvs.") => return None,
                _ => {}
            }
        }
        Some(())
    }
}

/// Whether [`super::venv`] reads `name`'s value: `UV_PROJECT_ENVIRONMENT`, `POETRY_VIRTUALENVS_IN_PROJECT` and
/// `PIPENV_VENV_IN_PROJECT`.
fn understood(name: &str) -> bool {
    matches!(
        name,
        "UV_PROJECT_ENVIRONMENT" | "POETRY_VIRTUALENVS_IN_PROJECT" | "PIPENV_VENV_IN_PROJECT"
    )
}

/// Whether a word names one of the [`REDIRECTS`], in any case (`cmd` ignores it).
fn names_redirect(word: &str) -> bool {
    let word = word.to_ascii_uppercase();
    REDIRECTS.iter().any(|redirect| word.contains(redirect))
}

/// Whether a command names the [`REDIRECTS`] only as [`super::venv`] reads them: as its own `NAME=value` for the
/// installer that reads it (`uv sync`'s `UV_PROJECT_ENVIRONMENT`, Poetry's and Pipenv's in-project switch), and nowhere
/// else.
fn redirects_understood(program: &str, arguments: &[String], assignments: &[String]) -> bool {
    let subcommand = positional(arguments).first().copied();
    let reads = |name: &str| match name {
        "UV_PROJECT_ENVIRONMENT" => program == "uv" && subcommand == Some("sync"),
        "POETRY_VIRTUALENVS_IN_PROJECT" => program == "poetry" && subcommand == Some("install"),
        "PIPENV_VENV_IN_PROJECT" => program == "pipenv" && matches!(subcommand, Some("install" | "sync")),
        _ => false,
    };
    let assigned = assignments.iter().all(|word| {
        let name = word.split('=').next().unwrap_or_default();
        !REDIRECTS.contains(&name) || reads(name)
    });
    let named = std::iter::once(program)
        .chain(arguments.iter().map(String::as_str))
        .any(names_redirect);
    assigned && !named
}

/// The words of `arguments` that aren't options.
pub(super) fn positional(arguments: &[String]) -> Vec<&str> {
    arguments.iter().map(String::as_str).filter(|word| !word.starts_with('-')).collect()
}

/// Whether `arguments` hold one of `options`, alone or with its `=value`, or a short one with its value joined on.
pub(super) fn has_option(arguments: &[String], options: &[&str]) -> bool {
    arguments.iter().any(|word| {
        options.iter().any(|option| {
            word == option
                || word
                    .strip_prefix(option)
                    .is_some_and(|rest| rest.starts_with('=') || (option.len() == 2 && !option.starts_with("--")))
        })
    })
}
