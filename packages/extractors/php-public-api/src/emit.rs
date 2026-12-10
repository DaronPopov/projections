//! The `api/v0` entities and relationships of a package's declarations: a namespace for each namespace with public
//! declarations, containing its classes, interfaces, traits, enums, functions and constants, each class containing its
//! public members, and its protected ones when it can be extended.

mod classes;
mod members;
mod text;

use text::*;

use crate::constants::*;
use crate::parse::*;
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

/// The entities and relationships being built, by ID, and what was left out and why.
#[derive(Default)]
pub struct Api {
    entities: BTreeMap<String, Value>,
    relationships: BTreeMap<String, Value>,
    /// Declarations declared again under an ID already taken, each `(path, line, ID)`.
    pub duplicates: Vec<(String, usize, String)>,
}

/// A declaration's fully qualified name: its namespace and its name.
fn qualified(namespace: &str, name: &str) -> String {
    if namespace.is_empty() {
        name.to_owned()
    } else {
        format!("{namespace}\\{name}")
    }
}

/// Whether a namespace is one of `selected` (or inside one); every namespace is when none is selected.
pub fn selected(namespace: &str, selected: &[String]) -> bool {
    selected.is_empty()
        || selected.iter().any(|chosen| {
            let chosen = chosen.trim_matches('\\');
            namespace == chosen || namespace.starts_with(&format!("{chosen}\\"))
        })
}

/// Where a declaration is: its file and line.
#[derive(Clone, Copy)]
struct Place<'a> {
    path: &'a str,
    line: usize,
}

impl Api {
    fn add(&mut self, id: String, kind: &str, label: &str, data: Value, place: Place<'_>, container: &str) -> bool {
        if self.entities.contains_key(&id) {
            self.duplicates.push((place.path.to_owned(), place.line, id));
            return false;
        }
        let entity = json!({
            "id": id, "kind": kind, "label": label, "data": data, "confidence": "authoritative",
            "evidence": [{"kind": "source", "source": place.path, "location": {"line": place.line}}],
        });
        self.entities.insert(id.clone(), entity);
        let relationship = format!("contains:{container}->{id}");
        self.relationships.insert(
            relationship.clone(),
            json!({"id": relationship, "kind": "contains", "from": container, "to": id, "confidence": "authoritative"}),
        );
        true
    }

    /// The data of a declaration: its signature, its contract and, when it is deprecated, a `deprecated` attribute.
    fn data(signature: String, contract: Map<String, Value>, declared: &Declared) -> Value {
        let mut data = json!({"signature": signature, "contract": contract});
        if let Some(reason) = deprecation(declared) {
            data["attributes"] = json!([{"name": "deprecated", "value": reason}]);
        }
        data
    }

    /// The namespace entity `namespace` is contained by, added the first time.
    fn namespace(&mut self, namespace: &str, place: Place<'_>) -> String {
        let id = format!("{NAMESPACE_PREFIX}{namespace}");
        if !self.entities.contains_key(&id) {
            let label = if namespace.is_empty() { GLOBAL_NAMESPACE } else { namespace };
            let entity = json!({
                "id": id, "kind": "module", "label": label, "confidence": "authoritative",
                "data": {
                    "signature": format!("namespace {label}"),
                    "contract": {"declaration": "module", "term": "namespace", "visibility": "public"},
                },
                "evidence": [{"kind": "source", "source": place.path, "location": {"line": place.line}}],
            });
            self.entities.insert(id.clone(), entity);
        }
        id
    }

    /// Adds one file's public declarations.
    pub fn declarations(&mut self, path: &str, declarations: &[Declaration], namespaces: &[String]) {
        for declaration in declarations {
            if !selected(&declaration.namespace, namespaces) {
                continue;
            }
            let declared = match &declaration.item {
                Item::Class(class) => &class.declared,
                Item::Function(function) => &function.declared,
                Item::Constant(constant) => &constant.declared,
            };
            if declared.doc.internal {
                continue;
            }
            let place = Place { path, line: declared.line };
            let container = self.namespace(&declaration.namespace, place);
            let name = qualified(&declaration.namespace, &declared.name);
            match &declaration.item {
                Item::Class(class) => self.class(class, &name, &container, path),
                Item::Function(function) => {
                    let callable = &function.callable;
                    let reference = if callable.by_reference { "&" } else { "" };
                    let signature = format!("function {reference}{}{}", declared.name, callable_text(callable));
                    let mut contract = contract("function", "function", Visibility::Public, declared);
                    contract.insert("signatures".into(), json!([signature_fact(callable, false)]));
                    let data = Self::data(signature, contract, declared);
                    self.add(format!("{ID_PREFIX}{name}()"), "function", &declared.name, data, place, &container);
                }
                Item::Constant(constant) => {
                    let signature = format!("const {} = {}", declared.name, constant.value);
                    let mut contract = contract("constant", "constant", Visibility::Public, declared);
                    contract.insert("readonly".into(), json!(true));
                    contract.insert("value".into(), json!(constant.value));
                    let data = Self::data(signature, contract, declared);
                    self.add(format!("{ID_PREFIX}{name}"), "constant", &declared.name, data, place, &container);
                }
            }
        }
    }

    /// The entities and relationships, each in ID order.
    pub fn build(self) -> (Vec<Value>, Vec<Value>) {
        (self.entities.into_values().collect(), self.relationships.into_values().collect())
    }
}
