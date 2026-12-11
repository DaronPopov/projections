//! The document's operations, each an `operation` entity (a `webhook` for an
//! OpenAPI 3.1 webhook) whose signature reads like a function's: its
//! operationId, parameters and request body, then its responses.
//!
//! `listPets(query limit?: integer = 20) → 200: Pet[], default: Error`

use crate::document::Document;
use crate::document::Shared;
use crate::inline::{Members, has_members};
use crate::messages::{body, parameters, responses};
use crate::types::quoted;
use crate::{attributes, headers, id_part, security};
use projections_extractor_sdk::{LabelFormat, json_pointer, label_parts};
use serde_json::{Value, json};
use std::collections::BTreeMap;

/// A path item's operations, by the keys OpenAPI 3.x and Swagger 2.0 give them.
const METHODS: [&str; 8] = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

/// One operation: its path item's key and the method under it.
pub struct Operation<'a> {
    /// `paths`, or `webhooks` for a webhook.
    pub container: &'a str,
    /// A path (`/pets/{petId}`) or, for a webhook, its name.
    pub key: &'a str,
    pub webhook: bool,
    pub method: &'a str,
    pub item: &'a Value,
    pub operation: &'a Value,
}

impl Operation<'_> {
    fn operation_id(&self) -> Option<&str> {
        self.operation
            .get("operationId")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
    }

    /// `operation:listPets`, or `operation:GET /pets` without an operationId (or with one another operation shares).
    fn id(&self, unique: bool) -> String {
        let prefix = if self.webhook { "webhook" } else { "operation" };
        match self.operation_id().filter(|_| unique) {
            Some(operation_id) => format!("{prefix}:{}", id_part(operation_id)),
            None if self.webhook => format!("{prefix}:{} {}", id_part(self.key), self.method.to_uppercase()),
            None => format!("{prefix}:{} {}", self.method.to_uppercase(), self.key),
        }
    }

    /// The operation's label as runs: its method in words, its path (or a webhook's name) in code, and that a webhook
    /// is one, in words.
    fn label(&self) -> Vec<(LabelFormat, String)> {
        let method = self.method.to_uppercase();
        let mut parts = vec![(LabelFormat::Text, format!("{method} ")), (LabelFormat::Code, self.key.to_owned())];
        if self.webhook {
            parts.push((LabelFormat::Text, " (webhook)".to_owned()));
        }
        parts
    }
}

/// Every operation of the document's paths and webhooks, and the members each declares in place (`inline`), with the
/// relationships to them.
pub fn operations(document: &Document, source: &str) -> (Vec<Value>, Vec<Value>) {
    let mut found = Vec::new();
    for (container, webhook) in [("paths", false), ("webhooks", true)] {
        for (key, item) in document.root.get(container).and_then(Value::as_object).into_iter().flatten() {
            if key.starts_with("x-") {
                continue;
            }
            let Some(item) = document.resolve(item) else { continue };
            for method in METHODS {
                if let Some(operation) = item.get(method).filter(|operation| operation.is_object()) {
                    found.push(Operation {
                        container,
                        key,
                        webhook,
                        method,
                        item,
                        operation,
                    });
                }
            }
        }
    }
    let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
    for operation in &found {
        if let Some(operation_id) = operation.operation_id() {
            *counts.entry(operation_id).or_default() += 1;
        }
    }
    for (operation_id, count) in &counts {
        if *count > 1 {
            document.note(format!(
                "operationId {operation_id} is used by {count} operations; they are identified by method and path instead"
            ));
        }
    }
    let mut entities = Vec::new();
    let mut relationships = Vec::new();
    for operation in &found {
        let unique = operation.operation_id().is_none_or(|id| counts.get(id) == Some(&1));
        let id = operation.id(unique);
        entities.push(entity(document, operation, id.clone(), source));
        let pointer = json_pointer(&[operation.container, operation.key, operation.method]);
        let mut members = Members::new(document, source, &id, pointer);
        inline_members(document, operation, &mut members);
        entities.extend(members.entities);
        relationships.extend(members.relationships);
    }
    (entities, relationships)
}

/// The members an operation declares in place (`inline`): its own parameters and form fields, then the properties of
/// the objects its own request body and responses declare. Shared ones are declarations of their own.
fn inline_members(document: &Document, operation: &Operation, members: &mut Members) {
    let parameters = parameters(document, operation);
    for located in parameters.others.iter().filter(|located| located.shared.is_none()) {
        members.parameter(located);
    }
    for located in parameters.form().filter(|located| located.shared.is_none()) {
        members.form_field(located);
    }
    if let Some(body) = parameters.body().filter(|body| body.shared.is_none())
        && let Some(schema) = body.parameter.get("schema").filter(|schema| has_members(schema))
    {
        members.object("body", schema, &format!("{}{}", body.pointer, json_pointer(&["schema"])));
    }
    if let Some(declared) = operation.operation.get("requestBody")
        && document.shared_name(declared, Shared::RequestBody).is_none()
        && let Some(body) = document.resolve(declared)
    {
        members.content(
            "body",
            body.get("content").and_then(Value::as_object),
            &json_pointer(&["requestBody"]),
        );
    }
    for (code, declared) in operation
        .operation
        .get("responses")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
    {
        if code.starts_with("x-") || document.shared_name(declared, Shared::Response).is_some() {
            continue;
        }
        let Some(response) = document.resolve(declared) else { continue };
        let at = json_pointer(&["responses", code]);
        match response.get("schema") {
            // Swagger 2.0: the response's own schema.
            Some(schema) if has_members(schema) => {
                let pointer = json_pointer(&[operation.container, operation.key, operation.method, "responses", code, "schema"]);
                members.object(code, schema, &pointer);
            }
            Some(_) => {}
            None => members.content(code, response.get("content").and_then(Value::as_object), &at),
        }
    }
}

fn entity(document: &Document, operation: &Operation, id: String, source: &str) -> Value {
    document.take_details();
    let signature = signature(document, operation);
    let headers = headers::of_operation(document, operation.operation);
    let details = document.take_details();
    let mut data = json!({
        "signature": signature,
        "method": operation.method.to_uppercase(),
    });
    data[if operation.webhook { "webhook" } else { "path" }] = json!(operation.key);
    if let Some(operation_id) = operation.operation_id() {
        data["operationId"] = json!(operation_id);
    }
    if let Some(tags) = operation
        .operation
        .get("tags")
        .filter(|tags| tags.as_array().is_some_and(|tags| !tags.is_empty()))
    {
        data["tags"] = tags.clone();
    }
    let security = security::requirements(document, operation.operation).map(|alternatives| {
        if alternatives.is_empty() {
            "none".to_owned()
        } else {
            alternatives.join(" | ")
        }
    });
    attributes::set(
        &mut data,
        attributes::attributes(security, headers, document.extensions(operation.operation), details),
    );
    let entity = json!({
        "id": id,
        "kind": if operation.webhook { "webhook" } else { "operation" },
        "confidence": "authoritative",
        "data": data,
        "evidence": document.evidence(source, &json_pointer(&[operation.container, operation.key, operation.method])),
    });
    let parts = operation.label();
    label_parts(
        entity,
        &parts.iter().map(|(format, text)| (*format, text.as_str())).collect::<Vec<_>>(),
    )
}

/// `deprecated listPets(petId, limit) → 200: Pet, 404: NotFound`: its parameters by name, shared request bodies and
/// responses by theirs, and an object it declares in place as `{…}`, since the operation's own parameters and those
/// objects' properties are members of their own (`inline`).
fn signature(document: &Document, operation: &Operation) -> String {
    let mut text = String::new();
    if operation.operation.get("deprecated") == Some(&Value::Bool(true)) {
        text.push_str("deprecated ");
    }
    text.push_str(operation.operation_id().unwrap_or_default());
    let parameters = parameters(document, operation);
    // Each parameter by name: a shared one by its declaration's, the operation's own by its own, its location, type
    // and default on its member (`inline`), so a changed constraint shows on that parameter alone.
    let mut inputs: Vec<String> = parameters
        .others
        .iter()
        .map(|located| located.shared.clone().unwrap_or_else(|| quoted(&located.name)))
        .collect();
    inputs.extend(body(document, operation, &parameters));
    text.push_str(&format!("({})", inputs.join(", ")));
    let responses = responses(document, operation);
    if !responses.is_empty() {
        text.push_str(&format!(" → {}", responses.join(", ")));
    }
    text
}
