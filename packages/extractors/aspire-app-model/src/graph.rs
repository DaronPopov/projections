//! The extraction: each AppHost a boundary around the resources it declares,
//! joined by the references, waits and parent links between them.

use crate::model::AppHost;
use projections_extractor_sdk::{extraction, relationship};
use serde_json::{Value, json};

/// The limits of reading an AppHost's source rather than running it.
pub(crate) const LIMITATIONS: [&str; 7] = [
    "The app model is read from the AppHost's C# source without building or running it: resources whose names are computed at run time, resources a helper in a package or another project adds, and calls on values the source doesn't trace to a resource are listed in metadata.unresolved rather than guessed.",
    "Helper methods (extension methods, including C# 14 extension blocks', and local functions) are followed when the AppHost's project declares them; calls into packages or other projects are read as the integration methods they name.",
    "Enum members, extension properties, switch expressions on constants and LINQ's Select, ToDictionary and ForEach over known collections are evaluated; any other lambda is read once, conditionally, with its parameters unknown.",
    "Conditions and loops aren't evaluated: what they add is included and marked conditional, a value a condition chooses (a variable assigned in a branch, a conditional expression, a helper's returns) is each alternative, conditionally, and a loop's resources are only found when their names are constant.",
    "#if, #elif and #else are evaluated against the symbols the project defines (DefineConstants) and the file's #define and #undef. Any other symbol (DEBUG, a template's options) is unknown: each branch it decides is conditional, with its full condition in data.condition, and each resource it adds is that branch's, named with its own test (db [UseSqlServer], db [else]).",
    "Kinds come from the Add method's name: an integration Projections doesn't know is a resource, with its method in data.method. Default images, ports and companion containers that integrations add (WithPgAdmin, WithRedisInsight) aren't modeled; their calls are listed in data.calls.",
    "Parameter and connection-string values are never read, only whether a parameter is secret.",
];

pub(crate) fn app_host_id(app: &AppHost) -> String {
    format!("app-host:{}", app.directory)
}

/// A resource's entity ID: its name, prefixed by its AppHost's directory unless that is the repository's root.
pub(crate) fn resource_id(app: &AppHost, name: &str) -> String {
    if app.directory == "." {
        name.to_owned()
    } else {
        format!("{}:{name}", app.directory)
    }
}

pub(crate) fn graph(apps: &[AppHost]) -> Value {
    let mut entities = Vec::new();
    let mut relationships = Vec::new();
    let mut unresolved = Vec::new();
    for app in apps {
        let host = app_host_id(app);
        let mut data = json!({"directory": app.directory, "files": app.files});
        if let Some(project) = &app.project {
            data["project"] = json!(project);
        }
        entities.push(json!({
            "id": host,
            "kind": "app-host",
            "label": app.label,
            "data": data,
            "evidence": app.files.iter().map(|file| json!({"kind": "file", "source": file})).collect::<Vec<_>>(),
            "confidence": "authoritative",
        }));
        // A resource is named by its key: its name, with its conditional compilation branch's own test when one adds it
        // (`db [UseSqlServer]`, see `Evaluator::branch_key`).
        for (key, resource) in &app.resources {
            let label = key.clone();
            let id = resource_id(app, &label);
            let mut data = resource.data.clone();
            if !resource.endpoints.is_empty() {
                data.insert("endpoints".into(), json!(resource.endpoints));
            }
            if !resource.calls.is_empty() {
                data.insert("calls".into(), json!(resource.calls));
            }
            if resource.conditional {
                data.insert("conditional".into(), json!(true));
            }
            if let Some(condition) = &resource.condition {
                data.insert("condition".into(), json!(condition));
            }
            entities.push(json!({
                "id": id,
                "kind": resource.kind,
                "label": label,
                "data": data,
                "evidence": [{"kind": "file", "source": resource.file, "location": {"line": resource.line}}],
                "confidence": "authoritative",
            }));
            relationships.push(relationship("contains", &host, &id));
        }
        for ((kind, from, to), edge) in &app.edges {
            // A call naming a resource that a condition left undeclared, or that is declared by name only elsewhere.
            if !app.resources.contains_key(from) || !app.resources.contains_key(to) {
                continue;
            }
            let mut item = relationship(kind, &resource_id(app, from), &resource_id(app, to));
            let mut data = json!({"via": edge.via});
            if edge.conditional {
                data["conditional"] = json!(true);
            }
            item["data"] = data;
            relationships.push(item);
        }
        let mut found = app.unresolved.clone();
        found.sort();
        found.dedup();
        unresolved.extend(
            found
                .into_iter()
                .map(|item| format!("{}:{}: {}", item.file, item.line, item.message)),
        );
    }
    let metadata = json!({
        "source": "Aspire AppHost C# source, read statically by Projections",
        "appHosts": apps.len(),
        "unresolved": unresolved,
        "limitations": LIMITATIONS,
    });
    extraction("architecture/v0", entities, relationships, Some(metadata))
}
