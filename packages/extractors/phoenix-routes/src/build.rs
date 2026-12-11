//! The `api/v0` extraction of a router: one entity per route, forward,
//! pipeline, live session and unresolved declaration. A pipeline's plugs and a
//! live session's options are recorded once, on it; each route names the
//! pipelines and live session it goes through.

use crate::router::{Route, Router, Target};
use projections_extractor_sdk::{LabelFormat, label_parts};
use serde_json::{Value, json};
use std::collections::BTreeMap;

/// An item's ID: its kind, its application's directory, then its key. A route's key is its path, then its verb
/// after a space, which sorts before any path character, so IDs order routes by path.
fn id(kind: &str, app: &str, key: &str) -> String {
    if app.is_empty() {
        format!("{kind}:{key}")
    } else {
        format!("{kind}:{app}:{key}")
    }
}

/// Pipelines as `pipe_through` names them: `:browser` for a pipeline, a plug module as it is.
fn pipe_list(names: &[String]) -> String {
    names
        .iter()
        .map(|name| {
            if name.starts_with(char::is_uppercase) {
                name.clone()
            } else {
                format!(":{name}")
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

/// What a route reaches and what it goes through, as one line: `ShopWeb.PageController :home pipe_through
/// [:browser]`, `live ShopWeb.UserLive.Index :index live_session :default`, `forward Plug.Swoosh.MailboxPreview`.
pub fn signature(route: &Route) -> String {
    let module = route.module.clone().unwrap_or_default();
    let mut signature = match (&route.target, &route.action) {
        (Target::Controller, Some(action)) => format!("{module} {action}"),
        (Target::Live, Some(action)) => format!("live {module} {action}"),
        (Target::Live, None) => format!("live {module}"),
        (Target::Forward, Some(options)) => format!("forward {module}, {options}"),
        (_, None) => format!("forward {module}"),
    };
    if let Some(name) = &route.name {
        signature.push_str(&format!(" as {name}"));
    }
    if !route.pipelines.is_empty() {
        signature.push_str(&format!(" pipe_through [{}]", pipe_list(&route.pipelines)));
    }
    if let Some(session) = &route.live_session {
        signature.push_str(&format!(" live_session :{session}"));
    }
    if !route.hosts.is_empty() {
        let hosts: Vec<String> = route.hosts.iter().map(|host| format!("{host:?}")).collect();
        signature.push_str(&format!(" host {}", hosts.join(", ")));
    }
    for option in &route.options {
        signature.push_str(&format!(" {option}"));
    }
    for condition in &route.conditions {
        signature.push_str(&format!(" {condition}"));
    }
    signature
}

fn with_conditions(mut signature: String, conditions: &[String]) -> String {
    for condition in conditions {
        signature.push_str(&format!(" {condition}"));
    }
    signature
}

fn evidence(source: &str, line: usize) -> Value {
    json!([{"kind":"phoenix-routes","source":source,"location":{"line":line}}])
}

/// The entities of `router`, in the application at `app` (its directory, `""` at the repository root).
pub fn entities(app: &str, router: &Router) -> Vec<Value> {
    let mut seen: BTreeMap<String, usize> = BTreeMap::new();
    let mut unique = |identity: String| {
        let count = seen.entry(identity.clone()).or_default();
        *count += 1;
        if *count == 1 { identity } else { format!("{identity} #{count}") }
    };
    let mut entities = Vec::new();
    for pipeline in &router.pipelines {
        let plugs = if pipeline.plugs.is_empty() {
            "no plugs".to_owned()
        } else {
            pipeline.plugs.join(" → ")
        };
        entities.push(json!({
            "id": unique(id("pipeline", app, &pipeline.name)), "kind": "pipeline", "label": pipeline.name,
            "confidence": "authoritative",
            "data": {
                "signature": with_conditions(plugs, &pipeline.conditions), "plugs": pipeline.plugs,
                "conditions": pipeline.conditions, "router": router.module,
            },
            "evidence": evidence(&pipeline.source, pipeline.line),
        }));
    }
    for session in &router.live_sessions {
        let options = if session.options.is_empty() {
            "no options".to_owned()
        } else {
            session.options.join(", ")
        };
        entities.push(json!({
            "id": unique(id("live_session", app, &session.name)), "kind": "live_session", "label": session.name,
            "confidence": "authoritative",
            "data": {
                "signature": with_conditions(options, &session.conditions), "options": session.options,
                "conditions": session.conditions, "router": router.module,
            },
            "evidence": evidence(&session.source, session.line),
        }));
    }
    for route in &router.routes {
        let (kind, identity, label) = match route.target {
            Target::Forward => ("forward", id("forward", app, &route.path), route.path.clone()),
            _ => (
                "route",
                id("route", app, &format!("{} {}", route.path, route.verb)),
                format!("{} {}", route.verb, route.path),
            ),
        };
        let target = match route.target {
            Target::Controller => "controller",
            Target::Live => "live",
            Target::Forward => "forward",
        };
        let entity = json!({
            "id": unique(identity), "kind": kind, "label": label, "confidence": "authoritative",
            "data": {
                "signature": signature(route), "verbs": [route.verb], "path": route.path, "target": target,
                "module": route.module, "action": route.action, "name": route.name, "pipelines": route.pipelines,
                "liveSession": route.live_session, "hosts": route.hosts, "options": route.options,
                "conditions": route.conditions, "router": router.module,
            },
            "evidence": evidence(&route.source, route.line),
        });
        // A route's label is its verb in words, then its path in code; a forward's is its path, code as undeclared.
        entities.push(match route.target {
            Target::Forward => entity,
            _ => label_parts(
                entity,
                &[(LabelFormat::Text, &format!("{} ", route.verb)), (LabelFormat::Code, &route.path)],
            ),
        });
    }
    for item in &router.unresolved {
        let first = item.text.lines().next().unwrap_or_default().trim();
        let label: String = if first.chars().count() > 80 {
            first.chars().take(79).chain(['…']).collect()
        } else {
            first.to_owned()
        };
        let identity = unique(id("unresolved", app, &format!("{}:{}", item.source, first)));
        let signature = with_conditions(item.reason.clone(), &item.conditions);
        entities.push(json!({
            "id": identity, "kind": "unresolved", "label": label, "confidence": "authoritative",
            "data": {
                "signature": signature, "text": item.text, "reason": item.reason, "conditions": item.conditions,
                "router": router.module,
            },
            "evidence": evidence(&item.source, item.line),
        }));
    }
    entities
}
