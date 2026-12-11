//! The commands that change what an installer after them sees: `activate` and `deactivate`, `export` and `set`, and
//! those that create a virtual environment.

/// The virtual environment `activate` enters: `source DIR/bin/activate` or `. DIR/bin/activate`, or
/// `DIR\Scripts\activate` (`.bat`, or with `call`) in a `cmd` script. Run rather than sourced in sh, it activates
/// nothing.
pub(super) fn activated(command: &[String], cmd: bool) -> Option<String> {
    let script = match command {
        [program, script] if !cmd && matches!(program.as_str(), "source" | ".") => script,
        [program, script] if cmd && program.eq_ignore_ascii_case("call") => script,
        [script] if cmd => script,
        _ => return None,
    };
    let parts: Vec<&str> = script.split(['/', '\\']).collect();
    let [directory @ .., folder, file] = parts.as_slice() else {
        return None;
    };
    let file = file.to_ascii_lowercase();
    (matches!(*folder, "bin" | "Scripts") && matches!(file.as_str(), "activate" | "activate.bat") && !directory.is_empty())
        .then(|| directory.join("/"))
}

/// Whether a command leaves the environment `activate` entered: `deactivate`, or in a `cmd` script `deactivate.bat`, a
/// path to it, or either with `call`.
pub(super) fn deactivates(command: &[String], cmd: bool) -> bool {
    let script = match command {
        [program, script] if cmd && program.eq_ignore_ascii_case("call") => script,
        [script] => script,
        _ => return false,
    };
    let name = script.rsplit(['/', '\\']).next().unwrap_or(script).to_ascii_lowercase();
    name == "deactivate" || (cmd && name == "deactivate.bat")
}

/// The variables an `export` (or a `cmd` script's `set`) assigns: every argument `NAME=value`; None for another
/// command, or one that assigns nothing it can read (`export NAME`, `set /p`).
pub(super) fn exported(command: &[String], cmd: bool) -> Option<Vec<(&str, &str)>> {
    let (keyword, arguments) = command.split_first()?;
    let assigns = keyword == "export" || (cmd && keyword.eq_ignore_ascii_case("set"));
    if !assigns {
        return None;
    }
    let pairs: Vec<(&str, &str)> = arguments.iter().filter_map(|word| word.split_once('=')).collect();
    // A word that assigns nothing (`export NAME`, `set /a`) may still name a redirect: read it as a command.
    (!pairs.is_empty() && pairs.len() == arguments.len()).then_some(pairs)
}

/// The virtual environment a command creates: `python -m venv DIR`, `python -m virtualenv DIR`, `virtualenv DIR` or
/// `uv venv [DIR]` (`.venv` by default). The destination is the first argument that is neither an option nor the
/// value of `--prompt` or `--python`.
pub(super) fn creates(program: &str, arguments: &[String]) -> Option<String> {
    let after = if program == "uv" && arguments.first().is_some_and(|word| word == "venv") {
        &arguments[1..]
    } else if program == "virtualenv" {
        arguments
    } else {
        let at = arguments
            .windows(2)
            .position(|pair| pair[0] == "-m" && matches!(pair[1].as_str(), "venv" | "virtualenv"))?;
        &arguments[at + 2..]
    };
    let mut words = after.iter();
    while let Some(word) = words.next() {
        if matches!(word.as_str(), "--prompt" | "--python" | "-p") {
            words.next();
        } else if !word.starts_with('-') {
            return Some(word.clone());
        }
    }
    (program == "uv").then(|| ".venv".to_owned())
}
