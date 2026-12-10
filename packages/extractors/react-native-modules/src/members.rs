//! What each platform's class implements of a spec's members: methods, commands and props by name, events by
//! emitting them.

use crate::android::Android;
use crate::bind::{Binding, Platform, Source, Via};
use crate::spec::{Member, Role};
use serde_json::{Value, json};

pub const MISSING: &str = "missing";
pub const IMPLEMENTED: &str = "implemented";
pub const EMITTED: &str = "emitted";
pub const NOT_EMITTED: &str = "never emitted";

pub fn spec_evidence(path: &str, line: usize) -> Value {
    json!({"kind": "codegen-spec", "source": path, "location": {"line": line}})
}

/// Whether a module's class on a platform implements its member: a method by name (`getConstants` by the name each
/// platform's generated base asks for too), an event by emitting it.
pub fn module_member(binding: &Binding, member: &Member) -> Option<String> {
    let names: &[&str] = match member.name.as_str() {
        "getConstants" => &["getConstants", "constantsToExport", "getTypedExportedConstants"],
        name => &[name][..],
    };
    let (method, emits) = match binding.source {
        Source::Ios(class) => (
            names.iter().any(|name| class.methods.contains_key(*name)),
            class.emits.contains(&member.name),
        ),
        Source::Android(class) => (names.iter().any(|name| class.has(name)), class.emits.contains(&member.name)),
        Source::Cpp(class) => (names.iter().any(|name| class.methods.contains_key(*name)), false),
    };
    match member.role {
        Role::Method | Role::Command => Some(if method { IMPLEMENTED } else { MISSING }.to_owned()),
        Role::Event if matches!(binding.source, Source::Cpp(_)) => None,
        Role::Event => Some(if emits { EMITTED } else { NOT_EMITTED }.to_owned()),
        Role::Prop => None,
    }
}

/// Whether a component's class on a platform implements its member: reads a prop (iOS) or sets it (Android), emits
/// an event, handles a command.
pub fn component_member(binding: &Binding, android: &Android, member: &Member) -> Option<String> {
    let name = &member.name;
    let implemented = match (binding.source, member.role) {
        (Source::Ios(class), Role::Prop) => class.props_read.contains(name) || class.view_properties.contains_key(name),
        (Source::Ios(class), Role::Event) => {
            return Some(
                if class.events.contains(name) || class.view_properties.contains_key(name) {
                    EMITTED
                } else {
                    NOT_EMITTED
                }
                .to_owned(),
            );
        }
        (Source::Ios(class), _) => class.methods.contains_key(name),
        (Source::Android(class), Role::Prop) => {
            class.has(&format!("set{}", upper_first(name)))
                || class.functions.iter().any(|f| f.react_prop.as_deref() == Some(name.as_str()))
        }
        (Source::Android(_), Role::Event) => {
            return Some(if android.event_names.contains(name) { EMITTED } else { NOT_EMITTED }.to_owned());
        }
        (Source::Android(class), _) => class.has(name),
        (Source::Cpp(_), _) => return None,
    };
    Some(if implemented { IMPLEMENTED } else { MISSING }.to_owned())
}

fn upper_first(name: &str) -> String {
    let mut chars = name.chars();
    chars
        .next()
        .map_or_else(String::new, |first| first.to_uppercase().chain(chars).collect())
}

/// Each member's attribute on each platform: what `check` says the binding there does, `missing` where the module
/// has none.
pub fn member_attributes(
    member: &Member,
    bindings: &[Binding],
    platforms: &[Platform],
    check: impl Fn(&Binding, &Member) -> Option<String>,
) -> Vec<(Platform, String)> {
    platforms
        .iter()
        .filter_map(|platform| match bindings.iter().find(|binding| binding.platform == *platform) {
            Some(binding) if binding.via == Via::Provider => None,
            Some(binding) => check(binding, member).map(|value| (*platform, value)),
            None if member.role == Role::Prop => None,
            None => Some((*platform, MISSING.to_owned())),
        })
        .collect()
}

pub fn member_evidence(member: &Member, path: &str, bindings: &[Binding]) -> Vec<Value> {
    let mut evidence = vec![spec_evidence(path, member.line)];
    for binding in bindings {
        let line = match binding.source {
            Source::Ios(class) => class.methods.get(&member.name).map(|method| method.line),
            Source::Android(class) => class.function(&member.name).map(|function| function.line),
            Source::Cpp(class) => class.methods.get(&member.name).copied(),
        };
        if let Some(line) = line {
            evidence.push(json!({"kind": binding.platform.name(), "source": binding.path, "location": {"line": line}}));
        }
    }
    evidence
}
