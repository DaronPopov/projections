//! Relevance hints for the Go extractors that load a module's packages.

use serde_json::Value;

/// The hints for the Go sources the package `patterns` match, within the module: `api/*.go` for `./api`,
/// `api/**/*.go` for `./api/...`, every Go file for `./...`, and for an import path, which may name any package,
/// every Go file too.
pub fn package_sources(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::literal;

    let every = || vec!["**/*.go".to_owned()];
    let Some(patterns) = inputs.get("patterns").and_then(Value::as_array) else {
        return every();
    };
    let mut hints: Vec<String> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for pattern in patterns.iter().filter_map(Value::as_str) {
        let Some(local) = pattern.strip_prefix("./").or_else(|| (pattern == ".").then_some("")) else {
            return every();
        };
        let (directory, recursive) = match local.strip_suffix("...") {
            Some(directory) => (directory.trim_end_matches('/'), true),
            None => (local.trim_end_matches('/'), false),
        };
        let glob = if recursive { "**/*.go" } else { "*.go" };
        let hint = if directory.is_empty() {
            glob.to_owned()
        } else {
            format!("{}/{glob}", literal(directory))
        };
        if seen.insert(hint.clone()) {
            hints.push(hint);
        }
    }
    if hints.is_empty() { every() } else { hints }
}
