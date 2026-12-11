//! What a declared prepare step installs and where: whether it installs Python packages, and the virtual environment it
//! installs them into.

use crate::environment::Step;
use std::collections::BTreeSet;
use std::path::Path;

mod destination;
mod effects;
mod shell;

use destination::destination;
use shell::{REDIRECTS, Shell};

/// Whether a prepare step's command installs Python packages: one of its commands runs an installer (uv, pip, Poetry,
/// Pipenv or PDM) with its install subcommand. A script this can't read installs them when its text names one, so its
/// need says to set `inputs.python` rather than add a step.
pub(super) fn installs(run: &[String]) -> bool {
    let Some(commands) = commands(run) else {
        let line = run.join(" ");
        return [
            "uv sync",
            "pip install",
            "pip3 install",
            "poetry install",
            "pipenv install",
            "pipenv sync",
            "pdm install",
            "pdm sync",
        ]
        .iter()
        .any(|installer| line.contains(installer));
    };
    commands.iter().any(|command| installer(command))
}

/// Whether a command runs an installer with its install subcommand.
fn installer(command: &[String]) -> bool {
    {
        let Some((program, arguments)) = program(command) else {
            return false;
        };
        let subcommands: Vec<&str> = arguments.iter().map(String::as_str).filter(|word| !word.starts_with('-')).collect();
        let pip = |subcommands: &[&str]| subcommands.first() == Some(&"install");
        match program.as_str() {
            "uv" => matches!(subcommands.as_slice(), ["sync", ..] | ["pip", "install", ..]),
            "poetry" => subcommands.first() == Some(&"install"),
            "pipenv" | "pdm" => matches!(subcommands.first(), Some(&("install" | "sync"))),
            program if is_pip(program) => pip(&subcommands),
            program if program == "py" || program.starts_with("python") => arguments
                .windows(2)
                .position(|pair| pair[0] == "-m" && is_pip(&pair[1]))
                .is_some_and(|at| {
                    pip(&arguments[at + 2..]
                        .iter()
                        .map(String::as_str)
                        .filter(|word| !word.starts_with('-'))
                        .collect::<Vec<_>>())
                }),
            _ => false,
        }
    }
}

/// Whether `program` is pip: `pip`, `pip3` or a versioned `pip3.12`.
fn is_pip(program: &str) -> bool {
    program
        .strip_prefix("pip")
        .is_some_and(|version| version.chars().all(|character| character.is_ascii_digit() || character == '.'))
}

/// A command's program, its file name without a `.exe` extension, lowercase, and its arguments: the words after any
/// leading `NAME=value` assignments.
fn program(command: &[String]) -> Option<(String, &[String])> {
    let at = command.iter().position(|word| !word.contains('='))?;
    let name = command[at].rsplit(['/', '\\']).next().unwrap_or(&command[at]).to_ascii_lowercase();
    let name = match name.strip_suffix(".exe") {
        Some(stem) => stem.to_owned(),
        None => name,
    };
    Some((name, &command[at + 1..]))
}

/// The virtual environment a prepare step installs into, from the project's root. Its commands are read in order, and
/// each installer's destination is the one that tool picks: a venv's own `pip` or `python -m pip` installs into that
/// venv, `uv sync` into `.venv` or its `UV_PROJECT_ENVIRONMENT`, an in-project Poetry or Pipenv into `.venv`, and pip,
/// `uv pip`, Poetry and Pipenv otherwise into the environment `activate` entered, else (`uv pip`, Poetry, Pipenv) the
/// `.venv` the step created. None when any installer's destination is ambiguous or they name several, or the script
/// can't be read, changes directory, runs a command only when another fails or in a pipeline or the background, or
/// sits outside the project: then the person sets `inputs.python`. `root` is the repository's, where the step's
/// directory is.
pub(super) fn venv(step: &Step, root: &Path) -> Option<String> {
    let commands = commands(&step.run)?;
    if commands.iter().any(|command| matches!(command[0].as_str(), "cd" | "pushd")) || !sequential(&step.run)? {
        return None;
    }
    if step
        .environment
        .iter()
        .any(|name| REDIRECTS.contains(&name.to_ascii_uppercase().as_str()))
    {
        return None;
    }
    // Poetry reads a `poetry.toml` beside the project it finds from its directory, which may keep it from any `.venv`.
    let directory = root.join(&step.directory);
    let settings = directory
        .ancestors()
        .take_while(|ancestor| ancestor.starts_with(root))
        .any(|ancestor| ancestor.join("poetry.toml").is_file());
    let cmd = is_cmd(&step.run);
    let mut shell = Shell::default();
    let mut installed = BTreeSet::new();
    for command in &commands {
        shell.follow(command, cmd)?;
        if installer(command) {
            installed.insert(tidy(&destination(command, &shell, settings)?));
        }
    }
    let name = (installed.len() == 1).then(|| installed.into_iter().next()).flatten()?;
    // One outside the step's directory (absolute, or above it) isn't found from the project's root.
    if name.starts_with('/') || name.contains(':') || name.split('/').any(|part| part == "..") || name.is_empty() {
        return None;
    }
    // The step's directory is repository-relative; the interpreter is found from the project's root.
    let directory: Vec<&str> = step.directory.split('/').filter(|part| !part.is_empty() && *part != ".").collect();
    let prefix: Vec<&str> = crate::project::prefix().split('/').filter(|part| !part.is_empty()).collect();
    let inside = directory.strip_prefix(prefix.as_slice())?;
    Some(
        inside
            .iter()
            .copied()
            .chain(std::iter::once(name.as_str()))
            .collect::<Vec<_>>()
            .join("/"),
    )
}

/// Whether a step runs a `cmd /c` script (`cmd`, `cmd.exe` or a path to it).
fn is_cmd(run: &[String]) -> bool {
    matches!(run, [shell, flag, _] if program(std::slice::from_ref(shell)).is_some_and(|(name, _)| name == "cmd") && flag.eq_ignore_ascii_case("/c"))
}

/// Whether every command of a step runs, one after another in its shell: its commands are joined only by `&&`, `;` or
/// a newline (cmd's `&`). None for a script this can't read.
fn sequential(run: &[String]) -> Option<bool> {
    let operators = match run {
        [_, _, script] if is_cmd(run) => super::cmd::operators(script)?,
        _ => crate::explore::typescript::prepare::shell::operators(run)?,
    };
    let joins = if is_cmd(run) { ["&&", "&"] } else { ["&&", ";"] };
    Some(operators.iter().all(|operator| joins.contains(&operator.as_str())))
}

/// A directory's path with `/` separators and without `.` or empty parts, `/`-led when absolute.
fn tidy(name: &str) -> String {
    let parts: Vec<&str> = name.split(['/', '\\']).filter(|part| !part.is_empty() && *part != ".").collect();
    let lead = if name.starts_with(['/', '\\']) { "/" } else { "" };
    format!("{lead}{}", parts.join("/"))
}

/// A step's commands, each its words: a `cmd /c` script's (`cmd`, `cmd.exe` or a path to it) as
/// [`super::cmd::commands`] reads it, or as the shared reader reads a `sh -c` script and any other command. None for a
/// script this can't read.
fn commands(run: &[String]) -> Option<Vec<Vec<String>>> {
    match run {
        [_, _, script] if is_cmd(run) => super::cmd::commands(script),
        _ => crate::explore::typescript::prepare::shell::commands(run),
    }
}
