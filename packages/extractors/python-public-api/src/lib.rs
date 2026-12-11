//! A Python package's public API, read statically.
//!
//! Finds the packages a project publishes from its `pyproject.toml` ([`layout`]), reads their modules through the
//! Context ([`modules`]) and has the shipped helper (`helper/python_public_api.py`) parse them with the standard
//! library's `ast` module, in an isolated interpreter that imports nothing of the project. No code of the examined
//! repository runs, so it needs no `--trust`.

mod constants;
pub mod interpreter;
pub mod layout;
mod modules;
pub mod requires;

use anyhow::{Context as _, Result, bail, ensure};
use constants::*;
use projections_extractor_sdk::{Context, Descriptor, Diagnostic, Trust, execute, extraction, fail, parse_json, repository_path, strings};
use serde_json::{Value, json};
use std::path::Path;

pub const ID: &str = "python-public-api";

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: "Python public API",
        description: "A Python package's public modules, functions, classes and constants, parsed without importing it",
        schema: SCHEMA,
        renderer: "api",
        trust: Trust::None,
        access: projections_extractor_sdk::Access::Files,
        // A function of the files: `ast.unparse` writes the same text on every Python from 3.9, and a Python too old
        // for the source's syntax fails rather than reading it differently.
        determinism: projections_extractor_sdk::Determinism::Pure,
        inputs: json!({
            "root": "The project's directory, holding pyproject.toml, relative to the repository; default the root",
            "packages": "Import names of the packages to read (`acme`, `acme.client`); default those pyproject.toml publishes",
            "python": "Python 3.9+ interpreter that parses the sources with its standard library, by name on PATH or absolute path; default python3, python or py -3"
        }),
        template_inputs: None,
        template_execution: None,
        detects: &["pyproject.toml", "**/pyproject.toml"],
    }
}

/// Parsing runs only the interpreter's standard library, never the repository's code, so it needs no trust: an
/// interpreter inside the repository, which the repository controls, is refused ([`interpreter::resolve`]).
pub fn requires_trust(_inputs: &Value) -> bool {
    false
}

/// The files whose changes may change what it shows, given `inputs`: its default relevance hints, globs relative to the
/// project ([`projections_extractor_sdk::relevance`]). Soft: they never limit what it reads.
pub fn relevance(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::*;
    under_input(inputs, "root", &[PYPROJECT, "**/*.py", "**/*.pyi"])
}

/// The programs this extractor runs with `inputs`, which `projections doctor` and `explore` check are installed.
pub fn programs(inputs: &Value) -> Vec<projections_extractor_sdk::Program> {
    let program = projections_extractor_sdk::Program::named(
        inputs,
        "python",
        DEFAULT_PYTHON,
        "install Python 3.9 or newer (https://www.python.org/downloads/); only its standard library is used",
    );
    // Without inputs.python, every default launcher would do.
    if inputs.get("python").is_some() {
        return vec![program];
    }
    let alternatives: Vec<&str> = DEFAULT_LAUNCHERS.iter().skip(1).map(|launcher| launcher[0]).collect();
    vec![program.or(&alternatives)]
}

pub fn collect(cx: &Context) -> Result<Value> {
    let d = cx.definition();
    let inputs = &d["inputs"];
    let root = match inputs.get("root") {
        Some(value) => repository_path(projections_extractor_sdk::text(value, "inputs.root")?)
            .context("inputs.root must be a directory relative to the project")?,
        None => String::new(),
    };
    let names = match inputs.get("packages") {
        Some(value) => strings(value, "inputs.packages")?,
        None => Vec::new(),
    };
    for name in &names {
        ensure!(
            !name.is_empty() && name.split('.').all(layout::is_identifier),
            "inputs.packages names Python import names such as `acme` or `acme.client`, not {name:?}"
        );
    }
    let manifest_path = join(&root, PYPROJECT);
    let files = cx.files()?;
    let manifest_exists = if names.is_empty() {
        // The manifest is the subject: a revision without it (before the project was added) has no API.
        cx.subject_exists(&manifest_path)?
    } else {
        cx.exists(&manifest_path)?
    };
    let manifest = if manifest_exists {
        Some(layout::manifest(&cx.read_source(&manifest_path)?).with_context(|| format!("Cannot read {manifest_path}"))?)
    } else {
        None
    };
    if names.is_empty() && manifest.is_none() {
        return Ok(empty());
    }
    let packages = layout::locate(manifest.as_ref(), &names, &root, files);
    if names.is_empty() {
        ensure!(
            !packages.is_empty(),
            "{manifest_path} publishes no package this extractor finds (none named after the project in src/ or beside it, \
             and no build backend lists one); name the import packages in inputs.packages"
        );
    } else {
        for name in &names {
            let found = packages.iter().find(|package| &package.name == name);
            let anchor = found.map_or_else(
                || join(&join(&root, SOURCE_DIRECTORY), &name.replace('.', "/")),
                |package| package.path.clone(),
            );
            cx.subject_found(&anchor, found.is_some());
        }
        if packages.is_empty() {
            return Ok(empty());
        }
    }
    let mut request_modules = Vec::new();
    for package in &packages {
        for module in modules::modules(package, files) {
            request_modules.push(json!({
                "name": module.name, "path": module.path, "package": module.package, "source": cx.read_source(&module.path)?,
            }));
        }
    }
    let package_names: Vec<&str> = packages.iter().map(|package| package.name.as_str()).collect();
    let request = json!({"packages": package_names, "modules": request_modules});
    let model = parse(cx, &request)?;
    if let Some(error) = model.get("error") {
        let message = error["message"].as_str().unwrap_or("The Python helper failed");
        let diagnostic = error["path"]
            .as_str()
            .map(|path| Diagnostic::new(message).at(path, error["line"].as_u64()));
        let headline = match too_old(cx, manifest.as_ref(), &root, files, error) {
            Some(unmet) => format!("{ID} can't read the package's source: {unmet}."),
            None => format!("{ID} can't read the package's source."),
        };
        return Err(fail(headline, diagnostic));
    }
    for warning in model["warnings"].as_array().into_iter().flatten() {
        let mut diagnostic = Diagnostic::new(warning["message"].as_str().unwrap_or_default());
        if let Some(path) = warning["path"].as_str() {
            diagnostic = diagnostic.at(path, warning["line"].as_u64());
        }
        cx.warn(diagnostic);
    }
    let entities = projections_extractor_sdk::array(&model["entities"], "entities")?.clone();
    ensure!(
        entities.iter().all(|entity| entity["data"]["signature"].is_string()),
        "Every Python API declaration must have `data.signature`"
    );
    let found: Vec<Value> = packages
        .iter()
        .map(|package| json!({"name": package.name, "path": package.path, "foundBy": package.found_by}))
        .collect();
    let metadata = json!({
        "ecosystem": ECOSYSTEM,
        "analysis": "Python source parsed with ast, never imported: __all__, else names not starting with _, of public modules",
        "packages": found,
    });
    let mut extraction = extraction(
        SCHEMA,
        entities,
        projections_extractor_sdk::array(&model["relationships"], "relationships")?.clone(),
        Some(metadata),
    );
    extraction["presence"] = json!("present");
    Ok(extraction)
}

fn empty() -> Value {
    extraction(SCHEMA, vec![], vec![], Some(json!({"ecosystem": ECOSYSTEM})))
}

/// Why the helper's parse `error` is the interpreter being older than the project requires ([`requires::unmet`]):
/// the helper reports the interpreter and its version with a module it can't parse.
fn too_old(cx: &Context, manifest: Option<&Value>, root: &str, files: &[String], error: &Value) -> Option<String> {
    let (interpreter, version) = (error["python"]["executable"].as_str()?, error["python"]["version"].as_str()?);
    let read = |file: &str| {
        files
            .binary_search_by(|listed| listed.as_str().cmp(file))
            .ok()
            .and_then(|_| cx.read_source(file).ok())
    };
    requires::unmet(&requires::declared(manifest, root, read)?, interpreter, version)
}

/// Runs the helper on `request` from the helper's own directory, never the repository's: isolated and without `site`
/// ([`PYTHON_OPTIONS`]), the interpreter imports only its standard library. `inputs.python` names the interpreter;
/// without it, the first of [`DEFAULT_LAUNCHERS`] that runs the helper does ([`runs_python`]).
fn parse(cx: &Context, request: &Value) -> Result<Value> {
    let d = cx.definition();
    let helper = cx.helper(
        INSTALLED_HELPER,
        Path::new(env!("CARGO_MANIFEST_DIR")).join(HELPER_DIRECTORY).join(HELPER_FILE),
    )?;
    ensure!(
        helper.is_file(),
        "{ID} requires the Python helper shipped with Projections ({}); this distribution is incomplete",
        helper.display()
    );
    let stdin = serde_json::to_string(request)?;
    let directory = helper.parent().map(Path::to_path_buf).unwrap_or_default();
    let path = cx.environment(&cx.granted()?).get("PATH").cloned();
    let repositories = repositories(cx);
    let run = |launcher: &[&str]| -> Result<String> {
        let interpreter = interpreter::resolve(launcher[0], path.as_deref(), &repositories)?;
        let mut argv = vec![interpreter.to_string_lossy().into_owned()];
        argv.extend(launcher[1..].iter().map(|part| (*part).to_owned()));
        argv.extend(PYTHON_OPTIONS.map(str::to_owned));
        argv.push(helper.to_string_lossy().into_owned());
        execute(cx, &directory, argv, Some(&stdin), Default::default(), false)
    };
    let output = match d["inputs"].get("python") {
        Some(value) => run(&[projections_extractor_sdk::text(value, "inputs.python")?])?,
        None => {
            let mut failures = Vec::new();
            let mut output = None;
            for launcher in DEFAULT_LAUNCHERS {
                match run(launcher) {
                    Ok(written) if runs_python(&written) => {
                        output = Some(written);
                        break;
                    }
                    Ok(_) => failures.push(format!("{} wrote no JSON", launcher.join(" "))),
                    Err(error) => failures.push(format!("{error:#}")),
                }
            }
            match output {
                Some(output) => output,
                None => bail!(
                    "{ID} parses the sources with Python 3.9 or newer, but none of {} ran it ({}); install Python 3 or name it in inputs.python",
                    DEFAULT_LAUNCHERS.map(|launcher| launcher.join(" ")).join(", "),
                    failures.join("; ")
                ),
            }
        }
    };
    parse_json(&output).context("The Python helper did not write JSON")
}

/// Whether a launcher ran the helper: it wrote the helper's JSON. Anything else (Windows' Microsoft Store alias for
/// `python3`, which only prints where to install Python, or a Python 2 `python`, which can't parse the helper) didn't.
fn runs_python(output: &str) -> bool {
    output.trim_start().starts_with('{')
}

/// The directories holding the examined repository, canonical: its root and the working checkout, where there are
/// any on disk. No interpreter inside them runs ([`interpreter::resolve`]).
fn repositories(cx: &Context) -> Vec<std::path::PathBuf> {
    ["root", "checkout"]
        .iter()
        .filter_map(|key| cx.request()["repository"][*key].as_str())
        .filter_map(|directory| Path::new(directory).canonicalize().ok())
        .collect()
}

/// `relative` inside `directory`, both relative to the project; empty means the project itself.
fn join(directory: &str, relative: &str) -> String {
    if directory.is_empty() {
        relative.to_owned()
    } else {
        format!("{directory}/{relative}")
    }
}

#[cfg(test)]
mod tests;
