//! The `api/v0` entities and relationships of a package's declarations: a namespace for each namespace with public
//! declarations, containing its classes, interfaces, traits, enums, functions and constants, each class containing its
//! public members, and its protected ones when it can be extended.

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

/// Whether an attribute is PHP's `#[\Deprecated]`, written with or without its namespace.
fn deprecation_attribute(attribute: &str) -> bool {
    let name = attribute.trim_start_matches("#[").trim_end_matches(']');
    let name = name.split('(').next().unwrap_or_default().trim_start_matches('\\');
    name == "Deprecated"
}

/// What a deprecated declaration's `deprecated` attribute says: the doc comment's text, else the `#[Deprecated]`
/// attribute's arguments, else that it is deprecated; `None` when it isn't.
fn deprecation(declared: &Declared) -> Option<String> {
    let attribute = declared.attributes.iter().find(|attribute| deprecation_attribute(attribute));
    let arguments = attribute.and_then(|attribute| {
        let inner = attribute.trim_start_matches("#[").trim_end_matches(']');
        let (_, arguments) = inner.split_once('(')?;
        Some(arguments.strip_suffix(')').unwrap_or(arguments).to_owned())
    });
    match (&declared.doc.deprecated, arguments) {
        (Some(text), _) if !text.is_empty() => Some(text.clone()),
        (_, Some(arguments)) if !arguments.is_empty() => Some(arguments),
        (None, None) if attribute.is_none() => None,
        _ => Some("yes".to_owned()),
    }
}

/// The `contract` every declaration starts from, with the facts its `declared` part gives.
fn contract(declaration: &str, term: &str, visibility: Visibility, declared: &Declared) -> Map<String, Value> {
    let mut contract = Map::new();
    contract.insert("declaration".into(), json!(declaration));
    contract.insert("term".into(), json!(term));
    contract.insert("visibility".into(), json!(visibility.keyword()));
    if !declared.attributes.is_empty() {
        contract.insert("attributes".into(), json!(declared.attributes));
    }
    if declared.doc.api {
        contract.insert("native".into(), json!({"api": true}));
    }
    contract
}

/// Sets `native.<key>` in `contract`.
fn native(contract: &mut Map<String, Value>, key: &str, value: Value) {
    let entry = contract.entry("native").or_insert_with(|| json!({}));
    entry[key] = value;
}

/// The parameter as a signature writes it: `public readonly ?Entry &...$entries = null`.
fn parameter_text(parameter: &Parameter) -> String {
    let mut parts = Vec::new();
    if let Some(promotion) = &parameter.promotion {
        parts.push(modifier_text(promotion, false));
    }
    if let Some(written) = &parameter.written_type {
        parts.push(written.clone());
    }
    let mut variable = String::new();
    if parameter.by_reference {
        variable.push('&');
    }
    if parameter.variadic {
        variable.push_str("...");
    }
    variable.push('$');
    variable.push_str(&parameter.name);
    parts.push(variable);
    if let Some(default) = &parameter.default {
        parts.push(format!("= {default}"));
    }
    parts.retain(|part| !part.is_empty());
    parts.join(" ")
}

/// A member's modifiers as PSR-12 orders them: `final`/`abstract`, the visibility and its `(set)` side, `static`,
/// `readonly`. `abstract` is left out for an interface's members, which are all abstract.
fn modifier_text(modifiers: &Modifiers, interface: bool) -> String {
    let mut parts = Vec::new();
    if modifiers.final_ {
        parts.push("final".to_owned());
    }
    if modifiers.abstract_ && !interface {
        parts.push("abstract".to_owned());
    }
    if modifiers.visibility.is_some() || modifiers.set.is_none() {
        parts.push(modifiers.visibility().keyword().to_owned());
    }
    if let Some(set) = modifiers.set {
        parts.push(format!("{}(set)", set.keyword()));
    }
    if modifiers.static_ {
        parts.push("static".to_owned());
    }
    if modifiers.readonly {
        parts.push("readonly".to_owned());
    }
    parts.join(" ")
}

/// A callable's parameters and return type as a signature writes them: `(string $key, int $limit = 10): array`.
fn callable_text(callable: &Callable) -> String {
    let parameters: Vec<String> = callable.parameters.iter().map(parameter_text).collect();
    let mut written = format!("({})", parameters.join(", "));
    if let Some(returns) = &callable.returns {
        written.push_str(": ");
        written.push_str(returns);
    }
    written
}

/// A callable's `contract.signatures` entry: its parameters and what it returns.
fn signature_fact(callable: &Callable, constructor: bool) -> Value {
    let parameters: Vec<Value> = callable
        .parameters
        .iter()
        .map(|parameter| {
            let mut fact = json!({
                "name": parameter.name,
                "type": {"text": parameter.written_type.clone().unwrap_or_default()},
                "optional": parameter.default.is_some() || parameter.variadic,
                "variadic": parameter.variadic,
                "passing": if parameter.by_reference { "ref" } else { "value" },
            });
            if let Some(default) = &parameter.default {
                fact["default"] = json!(default);
            }
            if !parameter.attributes.is_empty() {
                fact["attributes"] = json!(parameter.attributes);
            }
            fact
        })
        .collect();
    let returns = if constructor {
        CONSTRUCTOR_RETURNS.to_owned()
    } else {
        callable.returns.clone().unwrap_or_default()
    };
    json!({"parameters": parameters, "returns": {"text": returns}})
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

    fn class(&mut self, class: &ClassLike, name: &str, container: &str, path: &str) {
        let declared = &class.declared;
        let mut header = Vec::new();
        if class.modifiers.final_ {
            header.push("final".to_owned());
        }
        if class.modifiers.abstract_ {
            header.push("abstract".to_owned());
        }
        if class.modifiers.readonly {
            header.push("readonly".to_owned());
        }
        header.push(class.kind.keyword().to_owned());
        let mut signature = header.join(" ") + " " + &declared.name;
        if let Some(backing) = &class.backing {
            signature.push_str(&format!(": {backing}"));
        }
        if !class.extends.is_empty() {
            signature.push_str(&format!(" extends {}", class.extends.join(", ")));
        }
        if !class.implements.is_empty() {
            signature.push_str(&format!(" implements {}", class.implements.join(", ")));
        }
        if !class.traits.is_empty() {
            signature.push_str(&format!("\n{INDENT}use {};", class.traits.join(", ")));
        }
        let (kind, declaration) = match class.kind {
            ClassKind::Class | ClassKind::Trait => ("class", "class"),
            ClassKind::Interface => ("interface", "interface"),
            ClassKind::Enum => ("enum", "enum"),
        };
        let mut contract = contract(declaration, class.kind.keyword(), Visibility::Public, declared);
        if class.modifiers.abstract_ {
            contract.insert("abstract".into(), json!(true));
        }
        // Nothing extends a final class or an enum.
        let sealed = class.modifiers.final_ || class.kind == ClassKind::Enum;
        if sealed {
            contract.insert("sealed".into(), json!(true));
        }
        if let Some(backing) = &class.backing {
            contract.insert("underlying".into(), json!(backing));
        }
        let supertypes: Vec<Value> = class
            .extends
            .iter()
            .map(|base| json!({"relation": "extends", "type": base}))
            .chain(
                class
                    .implements
                    .iter()
                    .map(|interface| json!({"relation": "implements", "type": interface})),
            )
            .collect();
        if !supertypes.is_empty() {
            contract.insert("supertypes".into(), json!(supertypes));
        }
        if !class.traits.is_empty() {
            native(&mut contract, "traits", json!(class.traits));
        }
        if class.modifiers.readonly {
            native(&mut contract, "readonly", json!(true));
        }
        let id = format!("{ID_PREFIX}{name}");
        let data = Self::data(signature, contract, declared);
        if !self.add(
            id.clone(),
            kind,
            &declared.name,
            data,
            Place { path, line: declared.line },
            container,
        ) {
            return;
        }
        for member in &class.members {
            self.member(class, member, &id, path, sealed);
        }
    }

    /// Whether a member with `visibility` and `declared` is API: public, or protected in a class that can be extended,
    /// and not `@internal`. A final class's protected members can't be reached from outside it.
    fn reachable(visibility: Visibility, declared: &Declared, sealed: bool) -> bool {
        !declared.doc.internal
            && match visibility {
                Visibility::Public => true,
                Visibility::Protected => !sealed,
                Visibility::Private => false,
            }
    }

    fn member(&mut self, class: &ClassLike, member: &Member, class_id: &str, path: &str, sealed: bool) {
        let interface = class.kind == ClassKind::Interface;
        match member {
            Member::Method(method) => {
                let declared = &method.declared;
                if !Self::reachable(method.modifiers.visibility(), declared, sealed) {
                    return;
                }
                let callable = &method.callable;
                let constructor = declared.name.eq_ignore_ascii_case(CONSTRUCTOR);
                let reference = if callable.by_reference { "&" } else { "" };
                let signature = format!(
                    "{} function {reference}{}{}",
                    modifier_text(&method.modifiers, interface),
                    declared.name,
                    callable_text(callable)
                );
                let declaration = if constructor { "constructor" } else { "method" };
                let mut contract = contract(declaration, "method", method.modifiers.visibility(), declared);
                if method.modifiers.static_ {
                    contract.insert("static".into(), json!(true));
                }
                if method.modifiers.abstract_ || interface {
                    contract.insert("abstract".into(), json!(true));
                }
                if method.modifiers.final_ {
                    contract.insert("sealed".into(), json!(true));
                }
                contract.insert("signatures".into(), json!([signature_fact(callable, constructor)]));
                let data = Self::data(signature, contract, declared);
                let place = Place { path, line: declared.line };
                self.add(
                    format!("{class_id}::{}()", declared.name),
                    "method",
                    &declared.name,
                    data,
                    place,
                    class_id,
                );
                if constructor {
                    for parameter in &callable.parameters {
                        self.promoted(class, parameter, class_id, path, sealed);
                    }
                }
            }
            Member::Property(property) => self.property(class, property, class_id, path, sealed),
            Member::Constant(constant) => {
                let declared = &constant.declared;
                if !Self::reachable(constant.modifiers.visibility(), declared, sealed) {
                    return;
                }
                let written_type = constant
                    .written_type
                    .as_deref()
                    .map(|written| format!("{written} "))
                    .unwrap_or_default();
                let signature = format!(
                    "{} const {written_type}{} = {}",
                    modifier_text(&constant.modifiers, interface),
                    declared.name,
                    constant.value
                );
                let mut contract = contract("constant", "class constant", constant.modifiers.visibility(), declared);
                contract.insert("readonly".into(), json!(true));
                if constant.modifiers.final_ {
                    contract.insert("sealed".into(), json!(true));
                }
                if let Some(written) = &constant.written_type {
                    contract.insert("type".into(), json!({"text": written}));
                }
                contract.insert("value".into(), json!(constant.value));
                let data = Self::data(signature, contract, declared);
                let place = Place { path, line: declared.line };
                self.add(
                    format!("{class_id}::{}", declared.name),
                    "constant",
                    &declared.name,
                    data,
                    place,
                    class_id,
                );
            }
            Member::Case(case) => {
                let declared = &case.declared;
                if declared.doc.internal {
                    return;
                }
                let signature = match &case.value {
                    Some(value) => format!("case {} = {value}", declared.name),
                    None => format!("case {}", declared.name),
                };
                let mut contract = contract("variant", "case", Visibility::Public, declared);
                contract.insert("readonly".into(), json!(true));
                if let Some(value) = &case.value {
                    contract.insert("value".into(), json!(value));
                }
                let data = Self::data(signature, contract, declared);
                let place = Place { path, line: declared.line };
                self.add(
                    format!("{class_id}::{}", declared.name),
                    "member",
                    &declared.name,
                    data,
                    place,
                    class_id,
                );
            }
        }
    }

    /// A promoted constructor parameter's property.
    fn promoted(&mut self, class: &ClassLike, parameter: &Parameter, class_id: &str, path: &str, sealed: bool) {
        let Some(modifiers) = parameter.promotion else {
            return;
        };
        let property = Property {
            declared: Declared {
                name: parameter.name.clone(),
                line: parameter.line,
                doc: parameter.doc.clone(),
                attributes: parameter.attributes.clone(),
            },
            modifiers,
            written_type: parameter.written_type.clone(),
            default: None,
            hooks: None,
            promoted: true,
        };
        self.property(class, &property, class_id, path, sealed);
    }

    fn property(&mut self, class: &ClassLike, property: &Property, class_id: &str, path: &str, sealed: bool) {
        let declared = &property.declared;
        let visibility = property.modifiers.visibility();
        if !Self::reachable(visibility, declared, sealed) {
            return;
        }
        let mut modifiers = property.modifiers;
        // A readonly class's properties are all readonly.
        let readonly = modifiers.readonly || class.modifiers.readonly;
        modifiers.readonly = modifiers.readonly && !class.modifiers.readonly;
        let mut signature = modifier_text(&modifiers, class.kind == ClassKind::Interface);
        if let Some(written) = &property.written_type {
            signature.push(' ');
            signature.push_str(written);
        }
        signature.push_str(&format!(" ${}", declared.name));
        if let Some(default) = &property.default {
            signature.push_str(&format!(" = {default}"));
        }
        if let Some(hooks) = &property.hooks {
            let hooks: Vec<String> = hooks.iter().map(|hook| format!("{hook};")).collect();
            signature.push_str(&format!(" {{ {} }}", hooks.join(" ")));
        }
        let mut contract = contract("property", "property", visibility, declared);
        if let Some(written) = &property.written_type {
            contract.insert("type".into(), json!({"text": written}));
        }
        if modifiers.static_ {
            contract.insert("static".into(), json!(true));
        }
        if readonly {
            contract.insert("readonly".into(), json!(true));
        }
        if modifiers.abstract_ || class.kind == ClassKind::Interface {
            contract.insert("abstract".into(), json!(true));
        }
        if modifiers.final_ {
            contract.insert("sealed".into(), json!(true));
        }
        contract.insert(
            "access".into(),
            access(visibility, modifiers.set, readonly, property.hooks.as_deref()),
        );
        if property.promoted {
            native(&mut contract, "promoted", json!(true));
        }
        let data = Self::data(signature, contract, declared);
        let place = Place { path, line: declared.line };
        self.add(
            format!("{class_id}::${}", declared.name),
            "property",
            &declared.name,
            data,
            place,
            class_id,
        );
    }

    /// The entities and relationships, each in ID order.
    pub fn build(self) -> (Vec<Value>, Vec<Value>) {
        (self.entities.into_values().collect(), self.relationships.into_values().collect())
    }
}

/// A property's accessors: read with its visibility; written with its `(set)` visibility, else its own, unless it is
/// readonly or private to write, or declares hooks without a `set` hook.
fn access(visibility: Visibility, set: Option<Visibility>, readonly: bool, hooks: Option<&[String]>) -> Value {
    let mut access = json!({"read": visibility.keyword()});
    let write = set.unwrap_or(visibility);
    let settable = hooks.is_none_or(|hooks| hooks.is_empty() || hooks.iter().any(|hook| hook == "set"));
    if !readonly && write != Visibility::Private && settable {
        access["write"] = json!(write.keyword());
    }
    access
}
