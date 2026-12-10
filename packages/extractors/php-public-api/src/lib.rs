//! A PHP package's public API, read statically.
//!
//! Finds the package's sources from its `composer.json` `autoload` ([`composer`]), reads them through the Context,
//! splits each into tokens ([`lex`]) and reads its declarations ([`parse`]) without running PHP, and writes the public
//! ones as `api/v0` ([`emit`]). No PHP is needed and no code of the examined repository runs, so it needs no
//! `--trust`.

pub mod composer;
mod constants;
mod emit;
mod lex;
mod parse;
mod print;

use anyhow::{Context as _, Result, ensure};
use constants::*;
use projections_extractor_sdk::{Context, Descriptor, Diagnostic, Trust, extraction, repository_path, strings};
use serde_json::{Value, json};

pub const ID: &str = "php-public-api";

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: "PHP public API",
        description: "A Composer package's public namespaces, classes, interfaces, traits, enums, functions and constants, parsed without running PHP",
        schema: SCHEMA,
        renderer: "api",
        trust: Trust::None,
        access: projections_extractor_sdk::Access::Files,
        determinism: projections_extractor_sdk::Determinism::Pure,
        inputs: json!({
            "root": "The package's directory, holding composer.json, relative to the repository; default the root",
            "namespaces": "Namespaces to read (`Acme\\\\Ledger`), each with the namespaces inside it; default every namespace the package autoloads"
        }),
        template_inputs: None,
        template_execution: None,
        detects: &["composer.json", "**/composer.json"],
    }
}

/// Parsing runs nothing of the repository's, so it needs no trust.
pub fn requires_trust(_inputs: &Value) -> bool {
    false
}

/// The files whose changes may change what it shows, given `inputs`: its default relevance hints, globs relative to the
/// project ([`projections_extractor_sdk::relevance`]). Soft: they never limit what it reads.
pub fn relevance(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::*;
    under_input(inputs, "root", &[COMPOSER_JSON, "**/*.php"])
}

pub fn collect(cx: &Context) -> Result<Value> {
    let inputs = &cx.definition()["inputs"];
    let root = match inputs.get("root") {
        Some(value) => repository_path(projections_extractor_sdk::text(value, "inputs.root")?)
            .context("inputs.root must be a directory relative to the project")?,
        None => String::new(),
    };
    let namespaces = match inputs.get("namespaces") {
        Some(value) => strings(value, "inputs.namespaces")?,
        None => Vec::new(),
    };
    for namespace in &namespaces {
        ensure!(
            !namespace.trim_matches('\\').is_empty() && namespace.trim_matches('\\').split('\\').all(is_identifier),
            "inputs.namespaces names PHP namespaces such as `Acme\\Ledger`, not {namespace:?}"
        );
    }
    let manifest_path = composer::join(&root, COMPOSER_JSON);
    // The manifest is the subject: a revision without it (before the package was added) has no API.
    if !cx.subject_exists(&manifest_path)? {
        return Ok(empty());
    }
    let manifest = composer::manifest(&cx.read_source(&manifest_path)?).with_context(|| format!("Cannot read {manifest_path}"))?;
    let files = cx.files()?;
    let sources = composer::sources(&manifest, &root, files);
    ensure!(
        !composer::autoload(&manifest, "autoload").is_empty(),
        "{manifest_path} has no autoload (psr-4, psr-0, classmap or files) naming the package's sources, so there is no API to read"
    );
    let mut api = emit::Api::default();
    let mut unresolved = Vec::new();
    for source in &sources {
        let text = cx.read_source(&source.path)?;
        match lex::tokens(&text).and_then(|tokens| parse::declarations(&tokens)) {
            Ok(declarations) => api.declarations(&source.path, &declarations, &namespaces),
            Err(error) => {
                let message = error.to_string();
                let line = message
                    .strip_prefix("line ")
                    .and_then(|rest| rest.split(':').next())
                    .and_then(|line| line.parse::<u64>().ok());
                let reason = message.split_once(": ").map_or(message.as_str(), |(_, reason)| reason).to_owned();
                cx.warn(
                    Diagnostic::new(format!("{} can't be read, so its declarations are left out: {reason}", source.path))
                        .at(&source.path, line),
                );
                unresolved.push(json!({"source": source.path, "line": line, "reason": reason}));
            }
        }
    }
    for (path, line, id) in &api.duplicates {
        let message = format!("{id} is declared again; the first declaration, by path, is shown");
        cx.warn(Diagnostic::new(message).at(path, Some(*line as u64)));
    }
    let (entities, relationships) = api.build();
    let roots = composer::source_roots(&manifest, &root);
    let mut metadata = json!({
        "ecosystem": ECOSYSTEM,
        "analysis": "PHP source read statically, never run: the files composer.json autoloads, their public declarations and the protected members of classes that can be extended, leaving out @internal ones",
        "sources": roots,
        "files": sources.len(),
    });
    if let Some(name) = manifest["name"].as_str() {
        metadata["package"] = json!(name);
    }
    if !unresolved.is_empty() {
        metadata["unresolved"] = json!(unresolved);
    }
    let mut extraction = extraction(SCHEMA, entities, relationships, Some(metadata));
    extraction["presence"] = json!("present");
    Ok(extraction)
}

fn empty() -> Value {
    extraction(SCHEMA, vec![], vec![], Some(json!({"ecosystem": ECOSYSTEM})))
}

/// Whether `name` is a PHP identifier: a letter or underscore, then letters, digits and underscores.
fn is_identifier(name: &str) -> bool {
    let mut chars = name.chars();
    chars.next().is_some_and(|c| c.is_alphabetic() || c == '_') && chars.all(|c| c.is_alphanumeric() || c == '_')
}

#[cfg(test)]
mod tests;
