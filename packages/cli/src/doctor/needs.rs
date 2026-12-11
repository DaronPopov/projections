//! What a checkout still needs besides tools on `PATH`: what `projections explore` says each adopted proposal needs
//! (to install, build or configure, or the network it downloads from), and the package manager a commit's own Node install would run.

use super::item;
use serde_json::Value;
use std::path::Path;

/// The title of the package manager a commit's own Node install needs, when it isn't on `PATH`.
const NODE_INSTALLS: &str = "Node installs";

/// The title of the SDK a development build can't give custom renderers.
const RENDERER_SDK: &str = "Renderer SDK";

/// The title of a configuration a definition still needs.
const NEEDS_CONFIGURATION: &str = "Needs configuration";

/// The title of what a partial or shallow clone lacks.
pub(super) const CLONE: &str = "Clone";

/// The title of the network access a definition's extraction needs.
const NEEDS_NETWORK: &str = "Needs the network";

/// The items for what `definition` still needs ([`needs`]): an install, build or environment fails, configuration and
/// the network warn. A need
/// one of `found` (the definition's other items) already says is left out.
pub(super) fn items(definition: &Value, candidates: &[Value], found: &[Value]) -> Vec<Value> {
    let mut items = Vec::new();
    for need in needs(definition, candidates) {
        let message = need["message"].as_str().unwrap_or_default();
        // A toolchain explore and doctor both find missing is said once.
        if found.iter().any(|item| item["message"] == message) {
            continue;
        }
        let (status, title) = match need["kind"].as_str() {
            Some("install") => ("fail", "Needs an install"),
            Some("build") => ("fail", "Needs a build"),
            Some("environment") => ("fail", "Needs an environment"),
            // Nothing to install or set: it says why extracting offline fails.
            Some("network") => ("warn", NEEDS_NETWORK),
            _ => ("warn", NEEDS_CONFIGURATION),
        };
        items.push(item(status, title, message));
    }
    items
}

/// What `definition` still needs, as `projections explore` says for the candidate it adopts among `candidates`: what to
/// install, build or configure. Explore judges the proposal, so these hold only while the definition reads as proposed:
/// once its inputs or execution change (which is how a configuration need is met, and may make an install moot, as a
/// saved plan does Terraform's), doctor's own checks of its toolchain are what remain.
fn needs(definition: &Value, candidates: &[Value]) -> Vec<Value> {
    let Some(candidate) = candidates.iter().find(|candidate| candidate["adopted"] == definition["id"]) else {
        return Vec::new();
    };
    let proposed = crate::artifact::validate_definition(&candidate["definition"]).unwrap_or_else(|_| candidate["definition"].clone());
    let as_proposed = ["inputs", "execution"]
        .iter()
        .all(|field| definition.get(field) == proposed.get(field));
    candidate["needs"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|_| as_proposed)
        .cloned()
        .collect()
}

/// A warning for each package manager that isn't on `PATH` though a lockfile governing a definition that reads Node
/// packages names it: when the environment `report` declares no prepare steps, a commit whose lockfile differs from the
/// working tree's installs its own Node packages with it.
pub(super) fn node_installs(root: &Path, definitions: &[Value], report: Option<&Value>) -> Vec<Value> {
    if !report.is_some_and(|report| report["prepare"].as_array().is_none_or(Vec::is_empty)) {
        return Vec::new();
    }
    let unavailable: std::collections::BTreeSet<String> = definitions
        .iter()
        .filter(|definition| crate::runtime::reads_node_packages(definition))
        .flat_map(|definition| crate::runtime::unavailable_for(root, definition))
        .collect();
    unavailable
        .into_iter()
        .map(|unavailable| {
            item(
                "warn",
                NODE_INSTALLS,
                format!(
                    "{unavailable}. Without it, a commit whose lockfile differs from the working tree's can't install its own Node packages (with --trust) and borrows the working tree's (approximate)"
                ),
            )
        })
        .collect()
}

/// A warning when a definition has a custom renderer and this executable, a development build outside its source
/// checkout, has no `@githubnext/projections-sdk` to give it (see `scaffold::unreleased_sdk`).
pub(super) fn renderer_sdk(definitions: &[Value]) -> Option<Value> {
    definitions
        .iter()
        .any(|definition| definition["renderer"]["bundle"].is_string())
        .then_some(())?;
    let message = crate::scaffold::unreleased_sdk(
        crate::VERSION,
        crate::scaffold::source_checkout().as_deref(),
        crate::scaffold::packages_directory_set(),
    )?;
    Some(item("warn", RENDERER_SDK, message))
}

/// The report's last line: whether anything is missing.
pub(super) fn summary(report: &Value) -> String {
    match (report["ok"] == true, wanting(report)) {
        (true, 0) => "Nothing is missing.\n".to_owned(),
        (true, count) => format!(
            "Nothing required is missing, but {} what to set or install.\n",
            if count == 1 { "a warn above says" } else { "the warns above say" }
        ),
        (false, _) => "Something this checkout needs is missing; each fail says what to do.\n".to_owned(),
    }
}

/// How many of the report's warnings say something is missing, though nothing fails without it: a projection's
/// configuration, the package manager a commit's own install needs, or what a partial or shallow clone lacks.
fn wanting(report: &Value) -> usize {
    report["items"]
        .as_array()
        .into_iter()
        .flatten()
        .chain(
            report["projections"]
                .as_array()
                .into_iter()
                .flatten()
                .flat_map(|projection| projection["items"].as_array().into_iter().flatten()),
        )
        .filter(|item| [NEEDS_CONFIGURATION, NODE_INSTALLS, RENDERER_SDK, CLONE].contains(&item["title"].as_str().unwrap_or_default()))
        .count()
}
