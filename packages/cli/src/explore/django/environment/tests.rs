use super::steps::{installs, venv};
use super::*;

/// A repository root with no `poetry.toml` anywhere.
fn nowhere() -> &'static std::path::Path {
    std::path::Path::new("/nonexistent-repository")
}

fn step(run: &[&str], directory: &str) -> Step {
    Step {
        id: "deps".into(),
        run: run.iter().map(|word| (*word).to_owned()).collect(),
        key: vec![],
        directory: directory.into(),
        environment: vec![],
        timeout_ms: 600_000,
    }
}

#[test]
fn a_step_s_virtual_environment_is_where_it_installs_from_the_project_s_root() {
    assert_eq!(venv(&step(&["uv", "sync", "--frozen"], "."), nowhere()).as_deref(), Some(".venv"));
    assert_eq!(venv(&step(&["uv", "sync"], "tools"), nowhere()).as_deref(), Some("tools/.venv"));
    let pip = ["sh", "-c", "python3 -m venv env && env/bin/pip install -r requirements.txt"];
    assert_eq!(venv(&step(&pip, ""), nowhere()).as_deref(), Some("env"));
    assert_eq!(
        venv(&step(&["sh", "-c", "PIPENV_VENV_IN_PROJECT=1 pipenv sync"], ""), nowhere()).as_deref(),
        Some(".venv")
    );
    // Windows scripts are read too, their `set` assignments and backslashes kept.
    let windows = [
        "cmd",
        "/c",
        "python -m venv .venv && .venv\\Scripts\\pip install -r requirements.txt",
    ];
    assert_eq!(venv(&step(&windows, ""), nowhere()).as_deref(), Some(".venv"));
    let poetry = ["cmd", "/c", "set POETRY_VIRTUALENVS_IN_PROJECT=true&& poetry install --no-root"];
    assert_eq!(venv(&step(&poetry, ""), nowhere()).as_deref(), Some(".venv"));
    // One outside the project's checkout, or above the step's directory, isn't one explore can point to.
    let absolute = [
        "sh",
        "-c",
        "python3 -m venv /tmp/env && /tmp/env/bin/pip install -r requirements.txt",
    ];
    assert_eq!(venv(&step(&absolute, ""), nowhere()), None);
    assert_eq!(venv(&step(&["sh", "-c", "python3 -m venv ../env"], ""), nowhere()), None);
    // A script that changes directory, or an installer that picks its own location, can't be located.
    assert_eq!(venv(&step(&["sh", "-c", "cd web && uv sync"], ""), nowhere()), None);
    assert_eq!(venv(&step(&["poetry", "install"], ""), nowhere()), None);
    // An option's value isn't the destination, and quotes aren't part of the name.
    let prompt = [
        "sh",
        "-c",
        "python3 -m venv --prompt django .venv && .venv/bin/pip install -r requirements.txt",
    ];
    assert_eq!(venv(&step(&prompt, ""), nowhere()).as_deref(), Some(".venv"));
    let quoted = [
        "cmd",
        "/c",
        "python -m venv \".venv\" && \".venv\\Scripts\\pip.exe\" install -r requirements.txt",
    ];
    assert_eq!(venv(&step(&quoted, ""), nowhere()).as_deref(), Some(".venv"));
    assert_eq!(venv(&step(&["cmd", "/c", "python -m venv %VENV%"], ""), nowhere()), None);
    // The environment pip installs into, not another created beside it; several and none installing are ambiguous.
    let tooling = [
        "sh",
        "-c",
        "python3 -m venv tooling && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt",
    ];
    assert_eq!(venv(&step(&tooling, ""), nowhere()).as_deref(), Some(".venv"));
    let ambiguous = [
        "sh",
        "-c",
        "python3 -m venv tooling && python3 -m venv .venv && uv pip install -r requirements.txt",
    ];
    assert_eq!(venv(&step(&ambiguous, ""), nowhere()), None);
    assert_eq!(venv(&step(&["uv.exe", "sync"], ""), nowhere()).as_deref(), Some(".venv"));
    // An installer's own environment wins over one merely created beside it, a venv's python running pip included.
    assert_eq!(
        venv(&step(&["sh", "-c", "python3 -m venv tooling && uv sync --frozen"], ""), nowhere()).as_deref(),
        Some(".venv")
    );
    assert_eq!(
        venv(
            &step(&["env/bin/python", "-m", "pip", "install", "-r", "requirements.txt"], ""),
            nowhere()
        )
        .as_deref(),
        Some("env")
    );
    // Installers that name different environments are ambiguous, and an override only counts in its own command.
    let two = [
        "sh",
        "-c",
        "python3 -m venv tooling && tooling/bin/pip install uv && uv sync --frozen",
    ];
    assert_eq!(venv(&step(&two, ""), nowhere()), None);
    let scoped = ["sh", "-c", "UV_PROJECT_ENVIRONMENT=tooling uv venv tooling && uv sync --frozen"];
    assert_eq!(venv(&step(&scoped, ""), nowhere()), None);
    // `cmd.exe` scripts and newline-separated sh scripts are read as commands too.
    let exe = [
        "C:\\Windows\\System32\\cmd.exe",
        "/c",
        "python -m venv .venv && .venv\\Scripts\\pip.exe install -r requirements.txt",
    ];
    assert!(installs(&exe.map(str::to_owned)));
    assert_eq!(venv(&step(&exe, ""), nowhere()).as_deref(), Some(".venv"));
    let lines = ["sh", "-c", "python3 -m venv .venv\n.venv/bin/pip install \\\n  -r requirements.txt"];
    assert!(installs(&lines.map(str::to_owned)));
    assert_eq!(venv(&step(&lines, ""), nowhere()).as_deref(), Some(".venv"));
    // uv's environment override, set in the step, is where it installs; passed in from outside, it can't be told.
    let overridden = ["sh", "-c", "UV_PROJECT_ENVIRONMENT=env uv sync --frozen"];
    assert_eq!(venv(&step(&overridden, ""), nowhere()).as_deref(), Some("env"));
    let mut passed = step(&["uv", "sync"], "");
    passed.environment = vec!["UV_PROJECT_ENVIRONMENT".into()];
    assert_eq!(venv(&passed, nowhere()), None);
    assert_eq!(venv(&step(&["uv", "sync", "--active"], ""), nowhere()), None);
    let expected = if cfg!(windows) {
        "./tools/.venv/Scripts/python.exe"
    } else {
        "./tools/.venv/bin/python"
    };
    assert_eq!(interpreter("tools/.venv"), expected);
}

/// The environment a `sh -c` or `cmd /c` script's step installs into, from the project's root.
fn located(shell: &str, script: &str) -> Option<String> {
    let run = if shell == "cmd" {
        ["cmd", "/c", script]
    } else {
        ["sh", "-c", script]
    };
    venv(&step(&run, ""), nowhere())
}

#[test]
fn an_installer_that_never_uses_the_environment_created_beside_it_is_unlocated() {
    for (shell, script) in [
        // pip on `PATH` without `activate` is the system's, and uv, Poetry and Pipenv look only for `.venv`.
        ("sh", "python3 -m venv env && pip install -r requirements.txt"),
        ("sh", "python3 -m venv env && uv pip install -r requirements.txt"),
        ("sh", "python3 -m venv env && poetry install"),
        ("sh", "python3 -m venv .venv && pdm install"),
        // A script run rather than sourced activates nothing; a path to an interpreter is that interpreter.
        ("sh", "python3 -m venv env && env/bin/activate && pip install -r requirements.txt"),
        ("sh", ". env/bin/activate && /usr/bin/python3 -m pip install -r requirements.txt"),
        // An in-project switch scoped to another command, or only written out, switches nothing.
        ("sh", "POETRY_VIRTUALENVS_IN_PROJECT=true poetry config --list && poetry install"),
        ("sh", "echo POETRY_VIRTUALENVS_IN_PROJECT=true && poetry install"),
        // cmd's `set` keeps the space before `&&`, which Poetry doesn't read as true.
        ("cmd", "set POETRY_VIRTUALENVS_IN_PROJECT=true && poetry install"),
        // pip told to install elsewhere.
        (
            "sh",
            "python3 -m venv .venv && .venv/bin/pip install --target vendor -r requirements.txt",
        ),
        ("sh", "PIP_PREFIX=/opt/app .venv/bin/pip install -r requirements.txt"),
        ("sh", "env/bin/pip --python=other/bin/python install -r requirements.txt"),
        // A command that runs only when another fails, in a pipeline or in the background may not run in this shell.
        ("sh", "true || export UV_PROJECT_ENVIRONMENT=env; uv sync"),
        ("sh", "export UV_PROJECT_ENVIRONMENT=env | cat; uv sync"),
        ("sh", ". env/bin/activate & pip install -r requirements.txt"),
        ("cmd", "env\\Scripts\\activate || pip install -r requirements.txt"),
        // `deactivate` leaves the environment.
        ("sh", ". env/bin/activate && deactivate && pip install -r requirements.txt"),
        ("cmd", "env\\Scripts\\activate && deactivate && pip install -r requirements.txt"),
        // cmd's names ignore case: this is uv's `VIRTUAL_ENV`, which explore doesn't follow into `uv pip`.
        ("cmd", "set \"virtual_env=env\" && uv pip install -r requirements.txt"),
    ] {
        assert_eq!(located(shell, script), None, "{script}");
    }
}

#[test]
fn an_installer_s_environment_is_read_from_the_commands_before_it() {
    for (shell, script, expected) in [
        (
            "sh",
            "python3 -m venv env && . env/bin/activate && pip install -r requirements.txt",
            "env",
        ),
        ("sh", "source env/bin/activate\npython -m pip install -e .", "env"),
        ("sh", ". env/bin/activate && uv pip install -r requirements.txt", "env"),
        ("sh", ". env/bin/activate && uv sync --active", "env"),
        (
            "cmd",
            "python -m venv env && env\\Scripts\\activate && pip install -r requirements.txt",
            "env",
        ),
        ("cmd", "call env\\Scripts\\activate.bat && pip install -r requirements.txt", "env"),
        ("sh", "export UV_PROJECT_ENVIRONMENT=env && uv sync --frozen", "env"),
        ("sh", "export POETRY_VIRTUALENVS_IN_PROJECT=true\npoetry install --no-root", ".venv"),
        ("cmd", "set \"PIPENV_VENV_IN_PROJECT=1\" && pipenv sync", ".venv"),
        ("sh", "poetry config virtualenvs.in-project true && poetry install", ".venv"),
        ("sh", "uv venv && uv pip install -r requirements.txt", ".venv"),
        ("sh", "python3 -m virtualenv .venv && poetry install", ".venv"),
        ("sh", "FLAGS=1; uv sync --frozen", ".venv"),
        ("cmd", "set \"uv_project_environment=env\" && uv sync", "env"),
    ] {
        assert_eq!(located(shell, script).as_deref(), Some(expected), "{script}");
    }
}

#[test]
fn an_environment_a_setting_or_option_may_move_stays_unlocated() {
    for script in [
        "export VIRTUAL_ENV=env && uv pip install -r requirements.txt",
        "UV_PROJECT_ENVIRONMENT=env; uv sync",
        "uv venv env && uv pip install -r requirements.txt",
        "python3 -m venv .venv && poetry config virtualenvs.in-project false && poetry install",
        "POETRY_VIRTUALENVS_IN_PROJECT=false poetry install",
        "uv sync --directory web",
        "python3 -m venv .venv && poetry install -C web",
        "python3 -m venv .venv && pipenv install --system",
        ". env/bin/activate && POETRY_VIRTUALENVS_IN_PROJECT=true poetry install",
        "poetry --directory=tooling config virtualenvs.in-project true --local && poetry install",
    ] {
        assert_eq!(located("sh", script), None, "{script}");
    }
    // A `poetry.toml` beside the step's project, or above it, may keep Poetry from creating any environment
    // (`virtualenvs.create = false`) whatever its in-project switch says, or from the `.venv` it finds.
    let root = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(root.path().join("web")).unwrap();
    std::fs::write(root.path().join("web/poetry.toml"), "[virtualenvs]\ncreate = false\n").unwrap();
    for script in [
        "POETRY_VIRTUALENVS_IN_PROJECT=true poetry install",
        "poetry config virtualenvs.in-project true && poetry install",
        "python3 -m venv .venv && poetry install",
    ] {
        assert_eq!(venv(&step(&["sh", "-c", script], "web"), root.path()), None, "{script}");
        assert_eq!(
            venv(&step(&["sh", "-c", script], "web/app"), root.path()),
            None,
            "{script} below it"
        );
        assert!(
            venv(&step(&["sh", "-c", script], "api"), root.path()).is_some(),
            "{script} beside it"
        );
    }
    let mut passed = step(
        &["sh", "-c", "python3 -m venv .venv && .venv/bin/pip install -r requirements.txt"],
        "",
    );
    passed.environment = vec!["PIP_TARGET".into()];
    assert_eq!(venv(&passed, nowhere()), None);
}

#[test]
fn a_step_installs_packages_when_a_command_runs_an_installer() {
    let run = |words: &[&str]| words.iter().map(|word| (*word).to_owned()).collect::<Vec<_>>();
    for installing in [
        run(&["uv", "sync", "--frozen"]),
        run(&["sh", "-c", "python3 -m venv .venv && .venv/bin/pip3 install -r requirements.txt"]),
        run(&[
            "cmd",
            "/c",
            "python -m venv .venv && .venv\\Scripts\\pip.exe install -r requirements.txt",
        ]),
        run(&["sh", "-c", "python -m pip install --upgrade pip && uv pip install -e ."]),
        run(&["sh", "-c", "PIPENV_VENV_IN_PROJECT=1 pipenv sync"]),
        run(&["cmd", "/c", "set POETRY_VIRTUALENVS_IN_PROJECT=true&& poetry install --no-root"]),
    ] {
        assert!(installs(&installing), "{installing:?}");
    }
    // Installer text in another command's arguments installs nothing.
    assert!(!installs(&run(&[
        "sh",
        "-c",
        "python3 -m venv .venv && echo 'pip install -r requirements.txt'"
    ])));
    assert!(!installs(&run(&["pip", "list"])));
}

#[test]
fn proposed_steps_key_every_file_that_pins_the_dependencies() {
    let files = |names: &[&str]| names.iter().map(|name| (*name).to_owned()).collect::<Vec<_>>();
    let step = proposed(&files(&["requirements.txt", "requirements/dev.txt"])).unwrap();
    assert_eq!(step["key"], json!(["requirements*.txt", "requirements/**", "constraints*.txt"]));
    assert!(step["run"][2].as_str().unwrap().ends_with("install -r requirements.txt"));
    assert_eq!(proposed(&files(&["web/requirements.txt", "web/manage.py"])), None);
    // Poetry installs a src-layout library itself, and only the dependencies of a flat project.
    let poetry = |names: &[&str]| proposed(&files(names)).unwrap()["run"][2].as_str().unwrap().to_owned();
    assert!(poetry(&["poetry.lock", "pyproject.toml", "mysite/settings.py"]).contains("--no-root"));
    assert!(!poetry(&["poetry.lock", "pyproject.toml", "src/mylib/__init__.py"]).contains("--no-root"));
}
