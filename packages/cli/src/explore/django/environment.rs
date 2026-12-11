//! What a `django-schema` proposal needs of every revision's environment: it
//! imports the project, so each revision a sweep or comparison reads needs
//! Python with the project's dependencies installed. Explore proposes the
//! prepare step that installs them into `.venv` (by the project's lockfile:
//! uv, Poetry, Pipenv, or pip with its requirements or its own package) and
//! `inputs.python` for the interpreter there, and the proposal needs the step
//! until the environment file declares one that installs Python packages. A
//! declared step's interpreter is the virtual environment it installs into,
//! from the project's root; one explore can't locate needs `inputs.python`.

mod cmd;
mod steps;
#[cfg(test)]
mod tests;

use crate::environment::Step;
use serde_json::{Value, json};
use std::path::Path;
use steps::{installs, venv};

/// The interpreter of the virtual environment `venv` (from the project's root), as this platform lays it out.
pub(super) fn interpreter(venv: &str) -> String {
    let venv = venv.trim_start_matches("./");
    let venv = if venv.is_empty() { "." } else { venv };
    if cfg!(windows) {
        format!("./{venv}/Scripts/python.exe")
    } else {
        format!("./{venv}/bin/python")
    }
}

/// Sets the proposal's `inputs.python` and returns the environment it needs: nothing once the environment file
/// declares a prepare step that installs Python packages into a virtual environment explore can locate.
pub(super) fn prepare(definition: &mut Value, root: &Path, files: &[String]) -> Vec<Value> {
    let project = crate::project::directory(root);
    let steps = super::super::typescript::prepare::steps(&project);
    let installing: Vec<&Step> = steps.iter().filter(|step| installs(&step.run)).collect();
    // Any of them may install the project's environment (another may only install tooling): the first locatable one.
    if let Some(venv) = installing.iter().find_map(|step| venv(step, root)) {
        definition["inputs"]["python"] = json!(interpreter(&venv));
        return Vec::new();
    }
    if !installing.is_empty() {
        let ids: Vec<&str> = installing.iter().map(|step| step.id.as_str()).collect();
        return vec![json!({"kind": "configuration", "blocking": true, "message": format!(
            "the prepare steps that install Python packages ({}) install them into no virtual environment in the project explore can locate: set inputs.python to the interpreter they install the project's for",
            ids.join(", ")
        )})];
    }
    definition["inputs"]["python"] = json!(interpreter(".venv"));
    let file = format!("{}/{}", crate::project::directories()[0], crate::environment::FILE);
    let mut need = json!({"kind": "environment", "blocking": true});
    match proposed(files) {
        Some(step) => {
            need["message"] = json!(format!(
                "it imports the project, so every revision a sweep or comparison reads needs Python with the project's dependencies, and no prepare step installs them: add one to {file}, which runs in each revision's workspace (with --trust), such as {step}"
            ));
            need["prepare"] = step;
        }
        None => {
            need["message"] = json!(format!(
                "it imports the project, so every revision a sweep or comparison reads needs Python with the project's dependencies, and no prepare step installs them: add one to {file} that installs them into .venv, which runs in each revision's workspace (with --trust)"
            ));
        }
    }
    vec![need]
}

/// A command run in a shell, on this platform.
fn shell(unix: &str, windows: &str) -> Vec<String> {
    if cfg!(windows) {
        vec!["cmd".into(), "/c".into(), windows.into()]
    } else {
        vec!["sh".into(), "-c".into(), unix.into()]
    }
}

/// The prepare step that installs the project's dependencies into `.venv`, by the files among `files` that pin them;
/// none when the project's root has no Python dependency manifest.
fn proposed(files: &[String]) -> Option<Value> {
    let has = |file: &str| files.iter().any(|listed| listed == file);
    let (run, key): (Vec<String>, Vec<String>) = if has("uv.lock") {
        (
            ["uv", "sync", "--frozen"].map(str::to_owned).to_vec(),
            vec!["uv.lock".into(), "pyproject.toml".into()],
        )
    } else if has("poetry.lock") {
        // A src-layout package isn't importable from the project's root, so Poetry installs it; a flat project is
        // (and may be no package at all, which Poetry refuses to install).
        let root = if packaged(files) { "" } else { " --no-root" };
        (
            shell(
                &format!("POETRY_VIRTUALENVS_IN_PROJECT=true poetry install{root} --no-interaction"),
                &format!("set POETRY_VIRTUALENVS_IN_PROJECT=true&& poetry install{root} --no-interaction"),
            ),
            vec!["poetry.lock".into(), "pyproject.toml".into()],
        )
    } else if has("Pipfile.lock") {
        (
            shell("PIPENV_VENV_IN_PROJECT=1 pipenv sync", "set PIPENV_VENV_IN_PROJECT=1&& pipenv sync"),
            vec!["Pipfile.lock".into()],
        )
    } else if let Some(requirements) = requirements(files) {
        (
            shell(
                &format!("python3 -m venv .venv && .venv/bin/pip install -r {requirements}"),
                &format!("python -m venv .venv && .venv\\Scripts\\pip install -r {requirements}"),
            ),
            // A requirements file may include or constrain with others (`-r`, `-c`) beside it.
            vec!["requirements*.txt".into(), "requirements/**".into(), "constraints*.txt".into()],
        )
    } else {
        let manifests: Vec<String> = ["pyproject.toml", "setup.py", "setup.cfg"]
            .into_iter()
            .filter(|file| has(file))
            .map(str::to_owned)
            .collect();
        if manifests.is_empty() {
            return None;
        }
        (
            shell(
                "python3 -m venv .venv && .venv/bin/pip install -e .",
                "python -m venv .venv && .venv\\Scripts\\pip install -e .",
            ),
            manifests,
        )
    };
    // A nested project's step runs in its directory; keys are repository-relative.
    let prefix = crate::project::prefix();
    let key: Vec<String> = match prefix {
        "" => key,
        prefix => key.into_iter().map(|file| format!("{prefix}/{file}")).collect(),
    };
    let mut step = json!({"id": "python", "run": run, "key": key});
    if !prefix.is_empty() {
        step["directory"] = json!(prefix);
    }
    Some(step)
}

/// Whether the project lays its package out under `src/`: a `src/<package>/__init__.py` among `files`.
fn packaged(files: &[String]) -> bool {
    files.iter().any(|file| {
        file.strip_prefix("src/")
            .and_then(|rest| rest.strip_suffix("/__init__.py"))
            .is_some_and(|package| !package.is_empty() && !package.contains('/'))
    })
}

/// The requirements file that installs the project: `requirements.txt`, else a base or production one, else the first.
fn requirements(files: &[String]) -> Option<&str> {
    let listed: Vec<&str> = files
        .iter()
        .map(String::as_str)
        .filter(|file| {
            let (directory, name) = file.rsplit_once('/').unwrap_or(("", file));
            name.ends_with(".txt") && (name.starts_with("requirements") && directory.is_empty() || directory == "requirements")
        })
        .collect();
    [
        "requirements.txt",
        "requirements/base.txt",
        "requirements/production.txt",
        "requirements/prod.txt",
    ]
    .into_iter()
    .find(|preferred| listed.contains(preferred))
    .or_else(|| listed.first().copied())
}
