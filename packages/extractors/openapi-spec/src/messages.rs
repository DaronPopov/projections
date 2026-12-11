//! What an operation takes and returns: its parameters and request body, and
//! its responses, each written as its signature writes them.

use crate::document::{Document, Shared, Specification};
use crate::inline::{PARAMETERS, SUMMARY};
use crate::media::{inline_type, listed, media, operation_media, referenced, with_media};
use crate::operations::Operation;
use crate::types::{default, quoted, type_of};
use projections_extractor_sdk::json_pointer;
use serde_json::Value;
use std::collections::BTreeMap;

/// Where parameters sit in a signature: path, then query, header and cookie.
const LOCATIONS: [&str; 4] = ["path", "query", "header", "cookie"];

/// One located parameter: where it goes, its name, its definition (through any
/// `$ref`) and, when it is a shared one, the name an operation reads it as.
pub struct Located<'a> {
    pub location: String,
    pub name: String,
    pub parameter: &'a Value,
    pub shared: Option<String>,
    /// Where it is declared: its JSON pointer in the document, in its path item's or its operation's `parameters`.
    pub pointer: String,
}

/// An operation's parameters, the path item's and its own (which override
/// those with the same name and location), with Swagger's body and form
/// fields apart.
pub struct Parameters<'a> {
    /// Located parameters in signature order: by location, path parameters as the path names them, others by name.
    pub others: Vec<Located<'a>>,
    body: Option<Located<'a>>,
    form: Vec<Located<'a>>,
}

pub fn parameters<'a>(document: &Document<'a>, operation: &Operation<'a>) -> Parameters<'a> {
    let mut merged: BTreeMap<(String, String), Located<'a>> = BTreeMap::new();
    let item = json_pointer(&[operation.container, operation.key]);
    let own = json_pointer(&[operation.container, operation.key, operation.method]);
    for (list, parent) in [
        (operation.item.get("parameters"), &item),
        (operation.operation.get("parameters"), &own),
    ] {
        for (index, parameter) in list.and_then(Value::as_array).into_iter().flatten().enumerate() {
            let pointer = format!("{parent}{}", json_pointer(&["parameters", &index.to_string()]));
            let shared = document.shared_name(parameter, Shared::Parameter);
            // A shared parameter that can't be read (another file's) is still named, apart from the others.
            let located = match (document.resolve(parameter), shared) {
                (Some(resolved), shared) => Located {
                    location: text(resolved, "in"),
                    name: text(resolved, "name"),
                    parameter: resolved,
                    shared,
                    pointer,
                },
                (None, Some(shared)) => Located {
                    location: String::new(),
                    name: shared.clone(),
                    parameter,
                    shared: Some(shared),
                    pointer,
                },
                (None, None) => continue,
            };
            merged.insert((located.location.clone(), located.name.clone()), located);
        }
    }
    let mut result = Parameters {
        others: vec![],
        body: None,
        form: vec![],
    };
    for (_, located) in merged {
        match located.location.as_str() {
            "body" => result.body = Some(located),
            "formData" => result.form.push(located),
            _ => result.others.push(located),
        }
    }
    let rank = |location: &str| LOCATIONS.iter().position(|known| *known == location).unwrap_or(LOCATIONS.len());
    let position = |name: &str| operation.key.find(&format!("{{{name}}}")).unwrap_or(usize::MAX);
    result.others.sort_by(|a, b| {
        rank(&a.location)
            .cmp(&rank(&b.location))
            .then_with(|| {
                if a.location == "path" {
                    position(&a.name).cmp(&position(&b.name))
                } else {
                    std::cmp::Ordering::Equal
                }
            })
            .then_with(|| a.name.cmp(&b.name))
    });
    result
}

impl<'a> Parameters<'a> {
    /// A Swagger 2.0 operation's `formData` fields, its request body's.
    pub fn form(&self) -> impl Iterator<Item = &Located<'a>> {
        self.form.iter()
    }

    /// A Swagger 2.0 operation's `in: body` parameter, its request body.
    pub fn body(&self) -> Option<&Located<'a>> {
        self.body.as_ref()
    }
}

pub fn text(value: &Value, key: &str) -> String {
    value.get(key).and_then(Value::as_str).unwrap_or_default().to_owned()
}

/// `query limit?: integer(minimum: 1) = 20`. A path parameter is always required.
pub fn parameter_text(document: &Document, location: &str, name: &str, parameter: &Value) -> String {
    let required = location == "path" || parameter.get("required") == Some(&Value::Bool(true));
    let mut text = String::new();
    if parameter.get("deprecated") == Some(&Value::Bool(true)) {
        text.push_str("deprecated ");
    }
    text.push_str(&format!("{location} {}{}: ", quoted(name), if required { "" } else { "?" }));
    let schema = match document.specification {
        Specification::OpenApi3 => parameter.get("schema").or_else(|| first_schema(parameter.get("content"))),
        // A Swagger 2.0 parameter states its type, format, items and default itself.
        Specification::Swagger2 => Some(parameter),
    };
    match schema {
        Some(schema) => {
            text.push_str(&type_of(document, schema, 1));
            text.push_str(&default(schema));
        }
        None => text.push_str("any"),
    }
    text
}

/// A shared request body's signature: `body: NewPet (application/json, application/xml)`.
pub fn request_body_text(document: &Document, body: &Value) -> String {
    let required = body.get("required") == Some(&Value::Bool(true));
    let content = body.get("content").and_then(Value::as_object);
    format!("body{}: {}", optional(required), media(document, content))
}

/// A shared response's signature: its content's type, or `no content`.
pub fn response_text(document: &Document, response: &Value) -> String {
    described(document, response, &listed(document, &Value::Null, "produces")).unwrap_or_else(|| "no content".to_owned())
}

pub fn swagger_body(document: &Document, body: &Value) -> String {
    body.get("schema")
        .map_or_else(|| "any".to_owned(), |schema| type_of(document, schema, 1))
}

/// The schema of a parameter's first media type, for one described by `content`.
fn first_schema(content: Option<&Value>) -> Option<&Value> {
    let (_, first) = content?.as_object()?.iter().min_by_key(|(media, _)| *media)?;
    first.get("schema")
}

/// The request body as a parameter: `body: Pet`, `body?: { file: string } (multipart/form-data)`,
/// or a shared one by its name.
pub fn body(document: &Document, operation: &Operation, parameters: &Parameters) -> Option<String> {
    match document.specification {
        Specification::OpenApi3 => {
            let declared = operation.operation.get("requestBody")?;
            if let Some(name) = document.shared_name(declared, Shared::RequestBody) {
                return Some(name);
            }
            let body = document.resolve(declared)?;
            let required = body.get("required") == Some(&Value::Bool(true));
            let content = body.get("content").and_then(Value::as_object);
            Some(document.within("body", || {
                format!("body{}: {}", optional(required), operation_media(document, content))
            }))
        }
        Specification::Swagger2 => {
            let consumes = listed(document, operation.operation, "consumes");
            if let Some(body) = &parameters.body {
                if let Some(name) = &body.shared {
                    return Some(referenced(document, operation.operation, "consumes", name));
                }
                let required = body.parameter.get("required") == Some(&Value::Bool(true));
                let schema = match body.parameter.get("schema") {
                    Some(schema) => document.within("body", || inline_type(document, schema)),
                    None => "any".to_owned(),
                };
                return Some(format!("body{}: {}", optional(required), with_media(schema, &consumes)));
            }
            if parameters.form.is_empty() {
                return None;
            }
            let required = parameters
                .form
                .iter()
                .any(|field| field.parameter.get("required") == Some(&Value::Bool(true)));
            // Its own fields are members of their own (`inline`); shared ones read as their names.
            let mut fields: Vec<String> = parameters.form.iter().filter_map(|field| field.shared.clone()).collect();
            if parameters.form.iter().any(|field| field.shared.is_none()) {
                fields.push(PARAMETERS.to_owned());
            }
            let file = parameters
                .form
                .iter()
                .any(|field| field.parameter.get("type").and_then(Value::as_str) == Some("file"));
            let multipart = file || consumes.iter().any(|media| media == "multipart/form-data");
            let media = if multipart {
                "multipart/form-data"
            } else {
                "application/x-www-form-urlencoded"
            };
            let fields = match fields.as_slice() {
                [only] if only == PARAMETERS => SUMMARY.to_owned(),
                _ => format!("{{ {} }}", fields.join(", ")),
            };
            Some(format!("body{}: {fields} ({media})", optional(required)))
        }
    }
}

pub fn optional(required: bool) -> &'static str {
    if required { "" } else { "?" }
}

/// Responses by status code, `200: Pet`, `204`, numeric codes first, then
/// ranges (`5XX`), then `default`; a shared response by its name, `404: NotFound`.
pub fn responses(document: &Document, operation: &Operation) -> Vec<String> {
    let Some(responses) = operation.operation.get("responses").and_then(Value::as_object) else {
        return vec![];
    };
    let produces = listed(document, operation.operation, "produces");
    let mut codes: Vec<(&String, &Value)> = responses.iter().filter(|(code, _)| !code.starts_with("x-")).collect();
    let rank = |code: &str| match code.parse::<u16>() {
        Ok(number) => (0, number, String::new()),
        Err(_) if code == "default" => (2, 0, String::new()),
        Err(_) => (1, 0, code.to_owned()),
    };
    codes.sort_by_key(|(code, _)| rank(code));
    codes
        .into_iter()
        .map(|(code, response)| {
            if let Some(name) = document.shared_name(response, Shared::Response) {
                // A response without content is carried in no media type.
                let carries = document.resolve(response).is_some_and(|resolved| resolved.get("schema").is_some());
                return match carries {
                    true => format!("{code}: {}", referenced(document, operation.operation, "produces", &name)),
                    false => format!("{code}: {name}"),
                };
            }
            let Some(response) = document.resolve(response) else {
                return code.clone();
            };
            document
                .within(code, || described_inline(document, response, &produces))
                .map_or_else(|| code.clone(), |described| format!("{code}: {described}"))
        })
        .collect()
}

/// What a response carries: its content's type, with the media types that carry it unless only JSON.
fn described(document: &Document, response: &Value, produces: &[String]) -> Option<String> {
    match document.specification {
        Specification::OpenApi3 => response
            .get("content")
            .and_then(Value::as_object)
            .filter(|content| !content.is_empty())
            .map(|content| media(document, Some(content))),
        Specification::Swagger2 => response
            .get("schema")
            .map(|schema| with_media(type_of(document, schema, 1), produces)),
    }
}

/// What an operation's own response carries, as `described` writes it, but an object it declares in place reads `{…}`:
/// its properties are members of their own (`inline`).
fn described_inline(document: &Document, response: &Value, produces: &[String]) -> Option<String> {
    match document.specification {
        Specification::OpenApi3 => response
            .get("content")
            .and_then(Value::as_object)
            .filter(|content| !content.is_empty())
            .map(|content| operation_media(document, Some(content))),
        Specification::Swagger2 => response
            .get("schema")
            .map(|schema| with_media(inline_type(document, schema), produces)),
    }
}
