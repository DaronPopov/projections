//! Go toolchain support shared by the Go extractors.
//!
//! Runs the `helper/` Go module (or a compatible prebuilt helper) against the
//! project's packages with the project's own Go toolchain. The helper uses only
//! the Go standard library, so building it needs neither network access nor a
//! module cache. It loads and type-checks the matched packages once, then a
//! mode turns them into one JSON document; extractors choose the mode.

use anyhow::{Context as _, Result, bail, ensure};
use projections_extractor_sdk::{Context, Scratch, execute, input, parse_json, path, repository_path, run, strings, tool_failure};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::Path;

mod relevance;
pub use relevance::package_sources;

/// Where installed distributions keep the helper source.
pub const HELPER_ASSET: &str = "helpers/go";

/// The oldest toolchain that builds the helper; matches `helper/go.mod`.
pub const MINIMUM_GO: (u64, u64) = (1, 24);

/// The toolchain requirement, as reported for `extractor`.
pub fn requirement(extractor: &str) -> String {
    format!(
        "`{extractor}` requires the repository's Go toolchain (`go` {}.{} or newer) on `PATH` or `inputs.goPath`",
        MINIMUM_GO.0, MINIMUM_GO.1
    )
}

/// `inputs.patterns`: Go package patterns, default `["./..."]`, never flags.
pub fn patterns(definition: &Value) -> Result<Vec<String>> {
    let patterns = match definition["inputs"].get("patterns") {
        Some(v) => strings(v, "inputs.patterns")?,
        None => vec!["./...".into()],
    };
    ensure!(
        !patterns.is_empty() && !patterns.iter().any(|p| p.starts_with('-')),
        "inputs.patterns must contain Go package patterns, not command flags"
    );
    Ok(patterns)
}

/// `inputs.module`: the Go module's directory relative to the repository root,
/// `/`-separated, or `None` for the root itself (the default). It must stay
/// inside the repository.
pub fn module(definition: &Value) -> Result<Option<String>> {
    if definition["inputs"].get("module").is_none_or(Value::is_null) {
        return Ok(None);
    }
    let module = input(definition, "module", None)?;
    let module = repository_path(module).context("inputs.module must be a directory inside the repository")?;
    Ok((!module.is_empty()).then_some(module))
}

/// Runs the helper's `mode` over `patterns` in the module directory
/// ([`module`], default the repository root) and returns its parsed JSON output.
///
/// With `inputs.goHelperPath` the prebuilt helper runs directly. Otherwise the
/// shipped helper source runs with `go run` using the repository's Go
/// (`inputs.goPath`, default `go`), which must be at least [`MINIMUM_GO`]; Go
/// uses the user's own module cache, the build cache the runner gives every
/// extractor in `GOCACHE` (Projections' own, kept to a budget), a private `GOPATH`, a private
/// `GOTMPDIR` in the temporary directory and `GOTOOLCHAIN=local`, plus any `GOPATH`, `GOMODCACHE`,
/// `GOTOOLCHAIN` and `GOFLAGS` granted through `execution.environment`.
pub fn run_helper(cx: &Context, mode: &str, patterns: Vec<String>) -> Result<Value> {
    run_helper_with(cx, mode, vec![], patterns)
}

/// [`run_helper`] with the mode's own options (`-flag-check=<name>`), given before the patterns.
pub fn run_helper_with(cx: &Context, mode: &str, options: Vec<String>, patterns: Vec<String>) -> Result<Value> {
    cx.require_trust()?;
    let (root, d) = (cx.root(), cx.definition());
    let extractor = cx.extractor();
    let requirement = requirement(extractor);
    let directory = match module(d)? {
        // Refuses symlinks on the way, so the module stays inside the repository.
        Some(module) => path(root, &module, false, false)?,
        None => root.to_path_buf(),
    };
    let mut args = vec![mode.to_owned(), "-dir".into(), directory.to_string_lossy().into_owned()];
    args.extend(options);
    args.extend(patterns);
    if d["inputs"].get("goHelperPath").is_some() {
        let executable = input(d, "goHelperPath", None)?;
        let mut argv = vec![executable.to_owned()];
        argv.extend(args);
        return run(cx, root, argv, None, BTreeMap::new());
    }
    let helper = cx.helper(HELPER_ASSET, Path::new(env!("CARGO_MANIFEST_DIR")).join("helper"))?;
    ensure!(
        helper.join("go.mod").is_file() && helper.join("main.go").is_file(),
        "`{extractor}` requires the installed native Go helper assets (`go.mod` and `main.go`)"
    );
    let scratch = Scratch::temporary("go")?;
    let executable = input(d, "goPath", Some("go"))?;
    let executable = if executable.contains(['/', '\\']) && !Path::new(executable).is_absolute() {
        path(root, executable, false, false)?.to_string_lossy().into_owned()
    } else {
        executable.to_owned()
    };
    // Go builds in `go-build*` directories under GOTMPDIR (default: the system's
    // temporary directory) and leaves them behind when it is killed, for example
    // on a timeout. This one is removed when the extraction ends, and the runner
    // removes the temporary directory it gave the extractor however it ends.
    let work = Scratch::temporary("go-work")?;
    let mut env = go_environment(d, cx, &scratch.0, &executable)?;
    env.insert("GOTMPDIR".into(), work.0.to_string_lossy().into_owned());
    let output = execute(
        cx,
        &helper,
        vec![executable.clone(), "env".into(), "GOVERSION".into()],
        None,
        env.clone(),
        true,
    )
    .context(requirement.clone())?;
    if go_version(&output).is_some_and(|found| found < MINIMUM_GO) {
        bail!("{requirement}; found {}", output.trim());
    }
    if !env.contains_key("GOMODCACHE") {
        let cache = user_setting(cx, &helper, &executable, &env, "GOMODCACHE")?;
        ensure!(
            cache.is_some(),
            "Cannot determine the Go module cache from `go env GOMODCACHE`. \
             Set GOMODCACHE (or HOME/GOPATH) and grant it through execution.environment"
        );
        env.insert("GOMODCACHE".into(), cache.unwrap());
    }
    // The runner gives every extractor its own build cache; without one (run by
    // hand, or by another host), the user's, else a private one.
    if !env.contains_key("GOCACHE") {
        // The build cache only speeds builds up, so a private one is a safe fallback.
        let cache = user_setting(cx, &helper, &executable, &env, "GOCACHE")?
            .unwrap_or_else(|| scratch.0.join("cache").to_string_lossy().into_owned());
        env.insert("GOCACHE".into(), cache);
    }
    // The helper has no module requirements, so it builds without the module
    // cache or network whatever the project's GOFLAGS say; the flag stays on
    // the command line so GOFLAGS for the project's own `go list` is untouched.
    let mut argv = vec![executable, "run".into(), "-mod=mod".into(), ".".into()];
    argv.extend(args);
    run_go(cx, &helper, argv, env)
}

/// Variables that locate the user's own Go configuration (`go env -w` settings)
/// and default caches.
const GO_CONFIGURATION: [&str; 11] = [
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "XDG_CONFIG_HOME",
    "XDG_CACHE_HOME",
    "home",
    "GOENV",
    "GOPATH",
    "GOMODCACHE",
    "GOCACHE",
];

/// The [`GO_CONFIGURATION`] variables that only locate the user's configuration;
/// the rest are caches and `GOPATH`, which [`go_environment`] decides.
const USER_CONFIGURATION: &[&str] = GO_CONFIGURATION.split_at(8).0;

/// Runs the helper with the base environment, `env` and the definition's grants
/// except those that only locate the user's Go configuration: they serve
/// [`user_setting`], and the build never reads the user's `go env -w` settings.
fn run_go(cx: &Context, helper: &Path, argv: Vec<String>, env: BTreeMap<String, String>) -> Result<Value> {
    let granted: Vec<String> = cx
        .granted()?
        .into_iter()
        .filter(|name| !USER_CONFIGURATION.contains(&name.as_str()))
        .collect();
    let mut environment = cx.environment(&granted);
    environment.extend(env);
    let output = cx
        .run(helper, &argv, None, &environment)
        .map_err(|error| match toolchain_advice(&format!("{error:#}")) {
            Some(advice) => error.context(advice),
            None => tool_failure(&argv[0], error),
        })?;
    parse_json(&output.stdout).context("Extractor tool did not produce valid JSON")
}

/// What to do when the module needs a newer Go than the one that ran, which
/// `GOTOOLCHAIN=local` keeps from switching: Go says
/// `go: go.mod requires go >= 1.27.4 (running go 1.27.1; GOTOOLCHAIN=local)`.
fn toolchain_advice(failure: &str) -> Option<String> {
    let rest = &failure[failure.find("requires go >= ")? + "requires go >= ".len()..];
    let (needed, rest) = rest.split_once(" (running go ")?;
    let (running, _) = rest.split_once("; GOTOOLCHAIN=local)")?;
    Some(format!(
        "The module needs Go {needed}, and this `go` is {running}. Projections runs Go with GOTOOLCHAIN=local, so it \
         never switches toolchains by itself: install Go {needed} and put it first on PATH or name it in inputs.goPath, \
         or set GOTOOLCHAIN=auto and grant it through execution.environment, so Go switches to go{needed} (from its \
         module cache, or downloading it)"
    ))
}

/// A cache directory the user's own Go configuration selects, such as
/// `GOMODCACHE` or `GOCACHE`, so dependencies already downloaded and packages
/// already built are reused: what `go env <name>` reports, or `None` when it
/// reports no absolute directory (for example `GOCACHE=off`).
fn user_setting(cx: &Context, helper: &Path, executable: &str, env: &BTreeMap<String, String>, name: &str) -> Result<Option<String>> {
    let mut query = env.clone();
    query.remove("GOPATH");
    query.extend(cx.environment(&GO_CONFIGURATION.map(String::from)));
    let output = execute(
        cx,
        helper,
        vec![executable.to_owned(), "env".into(), name.into()],
        None,
        query,
        true,
    )?;
    let value = output.trim();
    Ok((!value.is_empty() && Path::new(value).is_absolute()).then(|| value.to_owned()))
}

/// A private GOPATH, the build cache the runner gives the extractor, the user's
/// module cache (resolved later unless granted), `GOTOOLCHAIN=local` so Go never
/// downloads another toolchain, and any of GOCACHE, GOPATH, GOMODCACHE,
/// GOTOOLCHAIN and GOFLAGS the definition grants through `execution.environment`
/// (the runner's `GOCACHE` replaces a granted one).
fn go_environment(d: &Value, cx: &Context, scratch: &Path, executable: &str) -> Result<BTreeMap<String, String>> {
    let mut env = BTreeMap::from([
        ("GOPATH".into(), scratch.join("gopath").to_string_lossy().into_owned()),
        ("GOTOOLCHAIN".into(), "local".into()),
    ]);
    let names = d["execution"]
        .get("environment")
        .map(|v| strings(v, "execution.environment"))
        .transpose()?
        .unwrap_or_default();
    let granted = cx.environment(&names);
    for name in ["GOCACHE", "GOPATH", "GOMODCACHE", "GOTOOLCHAIN"] {
        if let Some(value) = granted.get(name) {
            env.insert(name.into(), value.clone());
        }
    }
    if let Some(flags) = granted.get("GOFLAGS") {
        env.insert("GOFLAGS".into(), flags.clone());
    }
    if Path::new(executable).is_absolute() {
        let path = cx.environment(&[]).get("PATH").cloned().unwrap_or_default();
        let delimiter = if cfg!(windows) { ';' } else { ':' };
        env.insert(
            "PATH".into(),
            format!("{}{delimiter}{path}", Path::new(executable).parent().unwrap().display()),
        );
    }
    Ok(env)
}

/// Major and minor version from `go env GOVERSION` (`go1.24.3`, `go1.25rc1`,
/// `devel go1.26-abcdef ...`); `None` when unrecognized.
fn go_version(output: &str) -> Option<(u64, u64)> {
    let version = output.trim().trim_start_matches("devel ").strip_prefix("go")?;
    let mut parts = version.splitn(3, '.');
    let major = parts.next()?.parse().ok()?;
    let minor: String = parts.next()?.chars().take_while(char::is_ascii_digit).collect();
    Some((major, minor.parse().ok()?))
}

#[cfg(test)]
mod tests;
