//! Where an installer installs, by the rules of the tool that runs it.

use super::shell::{Shell, has_option, positional};
use super::{is_pip, program};

/// Where an installer installs, after the commands before it: None when it picks its own location or this can't tell.
pub(super) fn destination(command: &[String], shell: &Shell, settings: bool) -> Option<String> {
    let (program, arguments) = program(command)?;
    let assignments = &command[..command.len() - arguments.len() - 1];
    // A variable's value as the installer sees it: its own assignment, else one exported before it.
    let variable = |name: &str| {
        assignments
            .iter()
            .find_map(|word| word.strip_prefix(name).and_then(|rest| rest.strip_prefix('=')))
            .or_else(|| shell.exported.get(name).copied())
    };
    // Only the `.venv` the step created, and no other, is the one an installer that looks for it finds.
    let discovered = || (shell.created.len() == 1 && shell.created.contains(".venv")).then(|| ".venv".to_owned());
    // An installer told to read another directory's project installs for that one.
    let elsewhere = match program.as_str() {
        "uv" => &["--directory", "--project"][..],
        "poetry" => &["--directory", "-C", "--project", "-P"][..],
        _ => &[][..],
    };
    if has_option(arguments, elsewhere) {
        return None;
    }
    let path = command
        .iter()
        .find(|word| !word.contains('='))
        .map(String::as_str)
        .unwrap_or_default();
    match program.as_str() {
        "uv" if positional(arguments).first() == Some(&"sync") => {
            if arguments.iter().any(|word| word == "--active") {
                return shell.active.clone();
            }
            match variable("UV_PROJECT_ENVIRONMENT") {
                Some(value) if value.is_empty() || value.trim() != value => None,
                Some(value) => Some(value.to_owned()),
                None => Some(".venv".to_owned()),
            }
        }
        "uv" => {
            if has_option(arguments, &["--system", "--python", "-p", "--target", "--prefix"]) {
                return None;
            }
            shell.active.clone().or_else(discovered)
        }
        "poetry" | "pipenv" => {
            let (switch, on) = if program == "poetry" {
                ("POETRY_VIRTUALENVS_IN_PROJECT", "true")
            } else {
                ("PIPENV_VENV_IN_PROJECT", "1")
            };
            // `--system` installs outside any environment, and a `poetry.toml` may keep Poetry from creating one
            // (`virtualenvs.create = false`) or from the `.venv` it finds, whatever its in-project switch says.
            if arguments.iter().any(|word| word == "--system") || (program == "poetry" && settings) {
                return None;
            }
            let in_project = match variable(switch) {
                Some(value) if value == on => true,
                Some(_) => return None,
                None => program == "poetry" && shell.poetry_in_project,
            };
            match (in_project, &shell.active) {
                (true, Some(active)) if active != ".venv" => None,
                (true, _) => Some(".venv".to_owned()),
                (false, Some(active)) => Some(active.clone()),
                (false, None) => discovered(),
            }
        }
        // pip, or Python running it: a venv's own installs there, one found on `PATH` where `activate` pointed it.
        _ => {
            if has_option(arguments, &["--target", "-t", "--prefix", "--root", "--user", "--python"]) {
                return None;
            }
            let parts: Vec<&str> = path.split(['/', '\\']).collect();
            let own = parts.windows(2).position(|pair| {
                let name = pair[1].to_ascii_lowercase();
                let name = name.trim_end_matches(".exe");
                matches!(pair[0], "bin" | "Scripts") && (is_pip(name) || name.starts_with("python") || name == "py")
            });
            match own {
                Some(at) if at > 0 => Some(parts[..at].join("/")),
                Some(_) => None,
                // Only a bare program name is looked up where `activate` points; a path to an interpreter is that one.
                None if parts.len() == 1 && program != "pdm" => shell.active.clone(),
                None => None,
            }
        }
    }
}
