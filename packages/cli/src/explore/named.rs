//! Adopting a built-in extractor by name, though explore doesn't propose it
//! for this repository: `projections adopt repository-map`.

use super::{authored, candidate, candidates};
use crate::{extractors, runtime::Runner};
use anyhow::Result;
use serde_json::{Value, json};
use std::path::Path;

/// The candidates `projections adopt` accepts for `ids`: explore's, plus,
/// for each of `ids` that names a built-in extractor explore doesn't propose
/// here (such as `repository-map`, which it never proposes), one from that
/// extractor's template. A named candidate counts as adopted only when a
/// definition has its ID, or uses its extractor to read the same file or
/// project ([`target`]).
pub fn adoptable(runner: &Runner, root: &Path, ids: &[String]) -> Result<Vec<Value>> {
    let mut candidates = candidates(runner, root)?;
    let authored = authored(runner, root)?;
    let named: Vec<&String> = ids
        .iter()
        .filter(|id| !candidates.iter().any(|candidate| candidate["id"] == id.as_str()))
        .collect();
    for descriptor in extractors::catalog()["extractors"].as_array().into_iter().flatten() {
        let id = descriptor["id"].as_str().unwrap_or_default();
        if !named.iter().any(|named| *named == id) {
            continue;
        }
        let template = descriptor["template"].clone();
        let basis = json!({"named": true, "count": 0, "examples": []});
        let mut named = candidate(descriptor, id, basis, None, template);
        named["adopted"] = adopted(&authored, id, id, &named["definition"]["inputs"]);
        candidates.push(named);
    }
    Ok(candidates)
}

/// Recounts each of `candidates` as adopted the same way, whichever proposal made it: when a definition has its ID,
/// or uses its extractor to read the same file or project ([`target`]). Explore, trials and adopt then agree.
pub(super) fn recount(candidates: &mut [Value], authored: &[Value]) {
    for candidate in candidates.iter_mut() {
        let (id, extractor) = (
            candidate["id"].as_str().unwrap_or_default().to_owned(),
            candidate["extractor"].as_str().unwrap_or_default().to_owned(),
        );
        candidate["adopted"] = adopted(authored, &id, &extractor, &candidate["definition"]["inputs"]);
    }
}

/// The ID of the definition among `authored` that adopts candidate `id` of `extractor` with `inputs`, or null.
fn adopted(authored: &[Value], id: &str, extractor: &str, inputs: &Value) -> Value {
    let wanted = target(extractor, inputs);
    authored
        .iter()
        .find(|item| item["id"] == id || (item["extractor"] == extractor && target(extractor, &item["inputs"]) == wanted))
        .and_then(|item| item["id"].as_str())
        .map_or(Value::Null, |id| json!(id))
}

/// What a definition of the built-in extractor `id` with `inputs` reads, when it reads one file or project: its
/// workflow, its .NET project, its Rust crate, or its TypeScript program (its configurations, the root `tsconfig.json` when unset,
/// and entrypoints). `None` for an
/// extractor that reads the whole project.
fn target(id: &str, inputs: &Value) -> Option<Value> {
    if id == super::typescript::EXTRACTOR {
        // Its program: the configurations, as the extractor selects them (`tsconfig`, else `tsconfigs`, else the
        // root one), and any entrypoints.
        let tsconfigs = match (inputs.get("tsconfig"), inputs.get("tsconfigs")) {
            (Some(one), _) => json!([one]),
            (None, Some(several)) => several.clone(),
            (None, None) => json!(["tsconfig.json"]),
        };
        return Some(json!([tsconfigs, inputs.get("entrypoints")]));
    }
    if id == super::rust::EXTRACTOR {
        // Its crate: the manifest and the package in it.
        return Some(json!([
            inputs.get("manifestPath").unwrap_or(&json!("Cargo.toml")),
            inputs.get("package")
        ]));
    }
    let input = extractors::per_file_input(id)
        .or_else(|| matches!(id, "dotnet-public-api" | "dotnet-di" | "efcore-schema").then_some("project"))?;
    Some(inputs.get(input).cloned().unwrap_or(Value::Null))
}
