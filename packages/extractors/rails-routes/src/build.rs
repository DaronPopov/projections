//! The `api/v0` extraction of a route table: one entity per route, mount and
//! unresolved declaration, listed by path, and one per block that constrains
//! the routes inside it, whose constraints are recorded there, not on each route.

use crate::mapper::{Route, Scope, Unresolved};
use projections_extractor_sdk::{LabelFormat, label_parts};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::rc::Rc;

/// An entity's ID: its application's directory, its path, then what tells it from others at that path (a route's verbs,
/// a `constraints` block's keys) after a space, which sorts before any path character, so IDs order routes by path
/// with a resource's own routes before those nested under it.
fn id(kind: &str, app: &str, path: &str, qualifier: &str) -> String {
    let app = if app.is_empty() { String::new() } else { format!("{app}:") };
    if qualifier.is_empty() {
        format!("{kind}:{app}{path}")
    } else {
        format!("{kind}:{app}{path} {qualifier}")
    }
}

/// What a route reaches and how it is named and qualified, as one line:
/// `photos#show as photo`, `redirect("/articles")`, `mount Sidekiq::Web as sidekiq_web`.
pub fn signature(route: &Route) -> String {
    let mut signature = match (&route.controller, &route.action, &route.endpoint) {
        (_, _, Some(endpoint)) if route.mount => format!("mount {endpoint}"),
        (_, _, Some(endpoint)) => endpoint.clone(),
        (Some(controller), Some(action), _) => format!("{controller}#{action}"),
        (Some(controller), None, _) => format!("{controller}#:action"),
        _ => String::new(),
    };
    if let Some(name) = &route.name {
        signature.push_str(&format!(" as {name}"));
    }
    if !route.listed_constraints.is_empty() {
        signature.push_str(&format!(" constraints {}", route.listed_constraints.join(", ")));
    }
    if !route.defaults.is_empty() {
        signature.push_str(&format!(" defaults {}", route.defaults.join(", ")));
    }
    for condition in &route.conditions {
        signature.push_str(&format!(" {condition}"));
    }
    signature
}

fn evidence(source: &str, line: usize) -> Value {
    json!([{"kind":"rails-routes","source":source,"location":{"line":line}}])
}

/// Entities for the constrained scopes, routes and unresolved declarations of the application at `app` (its root
/// directory, `""` at the repository root).
pub fn entities(app: &str, routes: &[Route], unresolved: &[Unresolved], scopes: &[Rc<Scope>]) -> Vec<Value> {
    let mut seen: BTreeMap<String, usize> = BTreeMap::new();
    let mut unique = |identity: String| {
        let count = seen.entry(identity.clone()).or_default();
        *count += 1;
        if *count == 1 { identity } else { format!("{identity} #{count}") }
    };
    let mut entities = Vec::new();
    // Each scope's ID, by its index: its path, and what a `constraints` block constrains, so adding a block renumbers
    // only the blocks identical to it declared after it, and a route added never renumbers them.
    let mut ids: BTreeMap<usize, String> = BTreeMap::new();
    for scope in scopes {
        let identity = unique(id("scope", app, &scope.path, scope.identity.as_deref().unwrap_or("")));
        ids.insert(scope.index, identity.clone());
        let constraints: Vec<&str> = scope.constraints.iter().map(|c| c.text.as_str()).collect();
        entities.push(json!({
            "id": identity, "kind": "scope", "label": scope.path, "confidence": "authoritative",
            "data": {
                "signature": format!("constraints {}", constraints.join(", ")),
                "path": scope.path, "constraints": constraints,
                "scope": scope.parent.as_ref().map(|parent| &ids[&parent.index]),
            },
            "evidence": evidence(&scope.source, scope.line),
        }));
    }
    for route in routes {
        let verbs = route.verbs.join("|");
        let kind = if route.mount { "mount" } else { "route" };
        let identity = unique(id(kind, app, &route.path, if route.mount { "" } else { &verbs }));
        let entity = json!({
            "id": identity, "kind": kind, "label": route.path, "confidence": "authoritative",
            "data": {
                "signature": signature(route), "verbs": route.verbs, "path": route.path, "pattern": route.pattern,
                "controller": route.controller, "action": route.action, "endpoint": route.endpoint, "name": route.name,
                "constraints": route.listed_constraints, "defaults": route.defaults, "conditions": route.conditions,
                "scope": route.scope.as_ref().map(|scope| &ids[&scope.index]),
            },
            "evidence": evidence(&route.source, route.line),
        });
        // A route's label is its verbs in words, then its path in code; a mount's is its path, code as undeclared.
        entities.push(if route.mount {
            entity
        } else {
            label_parts(
                entity,
                &[(LabelFormat::Text, &format!("{verbs} ")), (LabelFormat::Code, &route.path)],
            )
        });
    }
    for item in unresolved {
        let first = item.text.lines().next().unwrap_or_default().trim();
        let label: String = if first.chars().count() > 80 {
            first.chars().take(79).chain(['…']).collect()
        } else {
            first.to_owned()
        };
        let identity = unique(id("unresolved", app, &format!("{}:{}", item.source, first), ""));
        let mut signature = item.reason.clone();
        for condition in &item.conditions {
            signature.push_str(&format!(" ({condition})"));
        }
        entities.push(json!({
            "id": identity, "kind": "unresolved", "label": label, "confidence": "authoritative",
            "data": {"signature": signature, "text": item.text, "reason": item.reason, "conditions": item.conditions},
            "evidence": evidence(&item.source, item.line),
        }));
    }
    entities
}
