//! The members an operation declares in place: its own parameters (not shared ones, which are declarations of their
//! own), and the properties of the object schemas its request body and responses declare inline. Each is an entity the
//! operation `contains`, as a named schema contains its properties, so a field added to a large inline response is one
//! added row, not a highlight inside a signature hundreds of lines long, and a comparator can classify it. The
//! operation's signature summarises them: its parameters by name and such an object as `{…}`,
//! `register(apply_markdown, client_gravatar) → 200: {…}`.
//!
//! IDs follow the operation's, so its members follow it: a parameter's adds its location and name,
//! `operation:listPets query limit`; a property's where it is declared and its name, `operation:register body
//! apply_markdown` or `operation:register 200 queue_id`, with the media type after the place when several media types
//! declare different objects there (`operation:upload body multipart/form-data file`). A Swagger 2.0 form field is a
//! property of the body, as an OpenAPI 3 form's is.

use crate::document::Document;
use crate::messages::{Located, parameter_text};
use crate::schemas::own_properties;
use crate::types::member;
use crate::{attributes, id_part};
use projections_extractor_sdk::{json_pointer, relationship};
use serde_json::{Map, Value, json};

/// What an inline object reads as in its operation's signature: its properties are members of their own.
pub const SUMMARY: &str = "{…}";

/// What a Swagger 2.0 form's own fields read as among its shared ones (`{ shared, … }`): each is a member of its own.
pub const PARAMETERS: &str = "…";

/// Whether `schema` is an object an operation declares in place, with properties of its own: those become members, and
/// it reads `{…}`. A referenced schema is a declaration of its own, and an array or a map is written out as a type.
pub fn has_members(schema: &Value) -> bool {
    schema.get("$ref").is_none() && !own_properties(schema).0.is_empty()
}

/// An operation's members as they are found, then as entities and the relationships to them.
pub struct Members<'a> {
    document: &'a Document<'a>,
    source: &'a str,
    /// The operation's ID and its JSON pointer in the document.
    operation: (&'a str, String),
    pub entities: Vec<Value>,
    pub relationships: Vec<Value>,
}

impl<'a> Members<'a> {
    pub fn new(document: &'a Document<'a>, source: &'a str, operation: &'a str, pointer: String) -> Self {
        Members {
            document,
            source,
            operation: (operation, pointer),
            entities: vec![],
            relationships: vec![],
        }
    }

    /// One of the operation's own parameters: `query limit?: integer = 20`, its details its own.
    pub fn parameter(&mut self, located: &Located) {
        let document = self.document;
        document.take_details();
        let signature = parameter_text(document, &located.location, &located.name, located.parameter);
        let id = format!("{} {} {}", self.operation.0, id_part(&located.location), id_part(&located.name));
        let mut data = json!({"signature": signature});
        attributes::set(
            &mut data,
            attributes::attributes(None, vec![], document.extensions(located.parameter), document.take_details()),
        );
        self.push(
            id,
            "parameter",
            &located.name,
            data,
            &format!("{}{}", located.pointer, json_pointer(&["name"])),
        );
    }

    /// A Swagger 2.0 `formData` field the operation declares itself: a property of its body, `alt?: string`, as an
    /// OpenAPI 3 form's object declares it.
    pub fn form_field(&mut self, located: &Located) {
        let document = self.document;
        document.take_details();
        let required = located.parameter.get("required") == Some(&Value::Bool(true));
        let signature = member(document, &located.name, located.parameter, required, 1);
        let id = format!("{} body {}", self.operation.0, id_part(&located.name));
        let mut data = json!({"signature": signature});
        attributes::set(
            &mut data,
            attributes::attributes(None, vec![], document.extensions(located.parameter), document.take_details()),
        );
        self.push(
            id,
            "property",
            &located.name,
            data,
            &format!("{}{}", located.pointer, json_pointer(&["name"])),
        );
    }

    /// The properties of the inline objects a `content` map (an OpenAPI 3 body or response) declares at `place`
    /// (`body`, or a response's status code), under `at`, its JSON pointer from the operation.
    pub fn content(&mut self, place: &str, content: Option<&Map<String, Value>>, at: &str) {
        let mut objects: Vec<(&String, &Value)> = content
            .into_iter()
            .flatten()
            .filter_map(|(media, object)| {
                object
                    .get("schema")
                    .filter(|schema| has_members(schema))
                    .map(|schema| (media, schema))
            })
            .collect();
        objects.sort_by_key(|(media, _)| *media);
        // Media types that carry one object share its members; different ones are told apart by their media type. One
        // object is the same members, as extracted: a description or an example one adds doesn't make another.
        let read: Vec<Vec<Value>> = objects.iter().map(|(_, schema)| self.read(schema)).collect();
        let alike = read.windows(2).all(|pair| pair[0] == pair[1]);
        for (index, (media, schema)) in objects.iter().enumerate() {
            if alike && index > 0 {
                break;
            }
            let pointer = format!("{}{at}{}", self.operation.1, json_pointer(&["content", media, "schema"]));
            let named = if alike { place.to_owned() } else { format!("{place} {media}") };
            self.object(&named, schema, &pointer);
        }
    }

    /// The properties of the inline object `schema` declares at `place`, under `at`, its JSON pointer in the document.
    pub fn object(&mut self, place: &str, schema: &Value, at: &str) {
        let (properties, _) = own_properties(schema);
        for ((name, (_, declared_at)), (label, data)) in properties.into_iter().zip(self.read(schema).into_iter().map(split)) {
            let id = format!("{} {place} {}", self.operation.0, id_part(name));
            self.push(id, "property", &label, data, &format!("{at}{declared_at}"));
        }
    }

    /// Each property an inline object declares, as its member is extracted: its name and its data (signature and
    /// attributes), in name order.
    fn read(&self, schema: &Value) -> Vec<Value> {
        let document = self.document;
        let (properties, required) = own_properties(schema);
        properties
            .into_iter()
            .map(|(name, (definition, _))| {
                document.take_details();
                let signature = member(document, name, definition, required.contains(name), 1);
                let mut data = json!({"signature": signature});
                attributes::set(
                    &mut data,
                    attributes::attributes(None, vec![], document.extensions(definition), document.take_details()),
                );
                json!([name, data])
            })
            .collect()
    }

    fn push(&mut self, id: String, kind: &str, label: &str, data: Value, pointer: &str) {
        self.relationships.push(relationship("contains", self.operation.0, &id));
        self.entities.push(json!({
            "id": id, "kind": kind, "label": label, "confidence": "authoritative",
            "data": data,
            "evidence": self.document.evidence(self.source, pointer),
        }));
    }
}

/// A property `read` as its name and data.
fn split(read: Value) -> (String, Value) {
    let name = read[0].as_str().unwrap_or_default().to_owned();
    (name, read[1].clone())
}
