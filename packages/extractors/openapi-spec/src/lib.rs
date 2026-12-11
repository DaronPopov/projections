//! OpenAPI: the HTTP API a committed OpenAPI 3.x or Swagger 2.0 document
//! describes, read statically as `api/v0` declarations.
//!
//! Each operation is a declaration whose signature reads like a function's
//! (its parameters and request body, then its responses), each named schema a
//! type and each of its properties a member, and each shared parameter,
//! request body and response a declaration too. Schemas and shared components
//! a document references by `$ref` read as their names, so a change to one
//! shows once, on it. Nothing runs and nothing is fetched: only the document
//! itself, at the examined revision, is read.

mod attributes;
mod document;
mod headers;
mod inline;
mod json;
mod media;
mod messages;
mod operations;
mod schemas;
mod security;
mod shared;
mod text;
mod types;

pub use document::{Document, Shared, Specification};

use anyhow::ensure;
use anyhow::{Context as _, Result};
use projections_extractor_sdk::{
    Access, Context, Descriptor, Determinism, KeyLines, Trust, extraction, input, parse_yaml, strings, without_bom,
};
use serde_json::{Value, json};

pub const ID: &str = "openapi-spec";

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: "OpenAPI",
        description: "The operations, schemas, shared parameters and responses, and security schemes an OpenAPI 3.x or Swagger 2.0 document declares, read from the committed JSON or YAML",
        schema: "api/v0",
        renderer: "api",
        trust: Trust::None,
        access: Access::Files,
        determinism: Determinism::Pure,
        inputs: json!({
            "document": "Path of the OpenAPI 3.x or Swagger 2.0 document, JSON or YAML",
            "extensions": "Array of x- extension names to keep as attributes, each exact or a prefix ending in * (x-acme-*); default none",
        }),
        template_inputs: Some(json!({"document": "openapi.yaml"})),
        template_execution: None,
        // Explore keeps the files whose top level declares `openapi: 3.x` or `swagger: "2.0"`, and those named for it.
        detects: &[
            "**/openapi.json",
            "**/openapi.yaml",
            "**/openapi.yml",
            "**/swagger.json",
            "**/swagger.yaml",
            "**/swagger.yml",
            "**/*.json",
            "**/*.yaml",
            "**/*.yml",
        ],
    }
}

pub fn requires_trust(_inputs: &Value) -> bool {
    false
}

/// The files whose changes may change what it shows, given `inputs`: its default relevance hints, globs relative to the
/// project ([`projections_extractor_sdk::relevance`]). Soft: they never limit what it reads.
pub fn relevance(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::*;

    named_or(inputs, &["document"], under(".", descriptor().detects))
}

const LIMITATIONS: [&str; 4] = [
    "Only the document itself is read: a $ref to another file reads as the name it points at, and isn't followed.",
    "Documentation (summaries, descriptions, examples) and extensions (x-*) other than those inputs.extensions names are left out, so changes to them don't show.",
    "Callbacks, links, servers and parameter serialization (style, explode) aren't described.",
    "Schemas, shared parameters, request bodies and responses read as their names where the document references them. An operation's own parameters, and the properties of an object its body or a response declares in place, are members it contains; other inline schemas are written out.",
];

/// The document's text as JSON: `.json` files are JSON, `.yaml` and `.yml`
/// YAML, and anything else whichever its first character says.
pub fn parse(path: &str, source: &str) -> Result<Value> {
    let source = without_bom(source);
    if is_json(path, source) {
        json::parse(source).with_context(|| format!("{path} isn't valid JSON"))
    } else {
        parse_yaml(source, path)
    }
}

fn is_json(path: &str, source: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    lower.ends_with(".json") || !(lower.ends_with(".yaml") || lower.ends_with(".yml")) && source.trim_start().starts_with('{')
}

/// The `api/v0` extraction of the document `root`, read from `path`, and what
/// reading it left out, keeping the `x-` extensions `extensions` names (see `extensions`).
/// Its evidence has no lines: [`extract_source`] reads them from the document's text.
pub fn extract(root: &Value, path: &str, extensions: &[String]) -> Result<(Value, Vec<String>)> {
    extract_located(root, path, extensions, KeyLines::default())
}

/// The `api/v0` extraction of the document whose text is `source`, read from `path`, as [`extract`] gives it, with
/// each declaration's evidence at the line of the key that declares it: an operation's method under its path, a
/// schema's, property's, shared component's or security scheme's name.
pub fn extract_source(path: &str, source: &str, extensions: &[String]) -> Result<(Value, Vec<String>)> {
    let root = parse(path, source)?;
    let source = without_bom(source);
    let lines = if is_json(path, source) {
        KeyLines::json(source)
    } else {
        KeyLines::yaml(source)
    };
    extract_located(&root, path, extensions, lines)
}

fn extract_located(root: &Value, path: &str, extensions: &[String], lines: KeyLines) -> Result<(Value, Vec<String>)> {
    let document = Document::new(root, path)?.with_extensions(extensions.to_vec()).with_lines(lines);
    let (mut entities, mut relationships) = operations::operations(&document, path);
    entities.extend(shared::shared(&document, path));
    let (schemas, contained) = schemas::schemas(&document, path);
    entities.extend(schemas);
    relationships.extend(contained);
    entities.extend(security::schemes(&document, path));
    let info = |key: &str| root.pointer(&format!("/info/{key}")).cloned().unwrap_or(Value::Null);
    let specification = match document.specification {
        Specification::OpenApi3 => "OpenAPI",
        Specification::Swagger2 => "Swagger",
    };
    let metadata = json!({
        "document": path,
        "specification": specification,
        "specificationVersion": document.version,
        "title": info("title"),
        "version": info("version"),
        "limitations": LIMITATIONS,
    });
    Ok((extraction("api/v0", entities, relationships, Some(metadata)), document.notes()))
}

pub fn collect(cx: &Context) -> Result<Value> {
    let path = input(cx.definition(), "document", None)?;
    // A revision before the document was added (or after it was removed) has no API.
    if !cx.subject_exists(path)? {
        let metadata = json!({"document": path, "limitations": LIMITATIONS});
        return Ok(extraction("api/v0", vec![], vec![], Some(metadata)));
    }
    let extensions = extensions(cx.definition())?;
    let (extraction, notes) = extract_source(path, &cx.read_source(path)?, &extensions)?;
    for note in notes {
        cx.diagnose(&note);
    }
    Ok(extraction)
}

/// `inputs.extensions`: the `x-` extensions to keep, each a name (`x-permission`) or a prefix ending in `*` (`x-acme-*`).
pub fn extensions(definition: &Value) -> Result<Vec<String>> {
    let Some(value) = definition["inputs"].get("extensions").filter(|value| !value.is_null()) else {
        return Ok(vec![]);
    };
    let names = strings(value, "inputs.extensions")?;
    for name in &names {
        ensure!(
            name.starts_with("x-"),
            "inputs.extensions names x- extensions, each exact or a prefix ending in *; {name:?} doesn't start with x-"
        );
    }
    Ok(names)
}

/// An ID segment for a name: `%` and spaces percent-encoded, since a space
/// separates a schema from its properties in their IDs.
fn id_part(name: &str) -> String {
    name.replace('%', "%25").replace(' ', "%20")
}

#[cfg(test)]
mod tests;
