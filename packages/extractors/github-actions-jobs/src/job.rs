//! What starts a workflow (`on:`) and what each job declares about how it runs: its runner, timeout, condition,
//! environment, container and services, the reusable workflow it calls, and the actions its steps use.

use crate::matrix;
use serde_json::{Map, Value, json};

/// The workflow's events in the order it declares them, each with its filters (`branches`, `paths-ignore`, `types`,
/// a schedule's `cron`, a dispatch's `inputs`…) in key order.
pub fn events(on: &Value) -> Vec<Value> {
    match on {
        Value::String(event) => vec![json!({"event": event})],
        Value::Array(events) => events
            .iter()
            .map(|event| json!({"event": event.as_str().map_or_else(|| event.to_string(), str::to_owned)}))
            .collect(),
        Value::Object(events) => events
            .iter()
            .map(|(event, config)| {
                let filters: Vec<Value> = match config {
                    Value::Object(filters) => filters
                        .iter()
                        .map(|(key, values)| json!({"key": key, "values": filter_values(values)}))
                        .collect(),
                    // `schedule:` is a list of `cron:` entries.
                    Value::Array(_) => vec![json!({"key": "cron", "values": filter_values(config)})],
                    _ => vec![],
                };
                if filters.is_empty() {
                    json!({"event": event})
                } else {
                    json!({"event": event, "filters": filters})
                }
            })
            .collect(),
        _ => vec![],
    }
}

/// A filter's values as text: a list's items, a mapping's keys (a dispatch's inputs), a schedule's crons.
fn filter_values(value: &Value) -> Vec<String> {
    match value {
        Value::Array(items) => items
            .iter()
            .map(|item| match item {
                Value::String(text) => text.clone(),
                Value::Object(entry) if entry.contains_key("cron") => scalar(&entry["cron"]),
                other => other.to_string(),
            })
            .collect(),
        Value::Object(entries) => entries.keys().cloned().collect(),
        Value::Null => vec![],
        other => vec![scalar(other)],
    }
}

fn scalar(value: &Value) -> String {
    value.as_str().map_or_else(|| value.to_string(), str::to_owned)
}

/// The labels `runs-on` asks for, and its runner group, if any.
fn runner(value: Option<&Value>) -> (Vec<String>, Option<String>) {
    match value {
        None | Some(Value::Null) => (vec![], None),
        Some(Value::Object(runner)) => (
            runner.get("labels").map(filter_values).unwrap_or_default(),
            runner.get("group").map(scalar),
        ),
        Some(other) => (filter_values(other), None),
    }
}

/// The actions a job's steps use, in order of first use, each once per version with how many steps use it, and how
/// many steps run a shell command.
fn steps(steps: Option<&Value>) -> Option<Value> {
    let steps = steps?.as_array()?;
    let mut actions: Vec<(String, Option<String>, usize)> = vec![];
    let mut commands = 0;
    for step in steps {
        if let Some(uses) = step.get("uses").and_then(Value::as_str) {
            // `owner/repo/path@ref`; a local (`./…`) or Docker (`docker://…`) action has no ref of its own.
            let (action, reference) = match uses.rsplit_once('@') {
                Some((action, reference)) if !uses.starts_with("docker://") && !uses.starts_with("./") => {
                    (action.to_owned(), Some(reference.to_owned()))
                }
                _ => (uses.to_owned(), None),
            };
            match actions.iter_mut().find(|(a, r, _)| *a == action && *r == reference) {
                Some(found) => found.2 += 1,
                None => actions.push((action, reference, 1)),
            }
        } else if step.get("run").is_some() {
            commands += 1;
        }
    }
    let actions: Vec<Value> = actions
        .into_iter()
        .map(|(action, reference, count)| {
            let mut entry = json!({"action": action, "count": count});
            if let Some(reference) = reference {
                entry["ref"] = Value::String(reference);
            }
            entry
        })
        .collect();
    Some(json!({"actions": actions, "run": commands, "total": steps.len()}))
}

/// What a job declares about how it runs, as its entity's data.
pub fn details(job: &Map<String, Value>) -> Map<String, Value> {
    let mut data = Map::new();
    let name = job.get("name").and_then(Value::as_str);
    if let Some(name) = name {
        data.insert("name".into(), json!(name));
    }
    let (runs_on, group) = runner(job.get("runs-on"));
    if !runs_on.is_empty() {
        data.insert("runsOn".into(), json!(runs_on));
    }
    if let Some(group) = group {
        data.insert("runnerGroup".into(), json!(group));
    }
    for (key, field) in [
        ("timeout-minutes", "timeoutMinutes"),
        ("if", "if"),
        ("continue-on-error", "continueOnError"),
    ] {
        if let Some(value) = job.get(key) {
            data.insert(field.into(), value.clone());
        }
    }
    if let Some(environment) = job.get("environment") {
        let name = environment.get("name").unwrap_or(environment);
        data.insert("environment".into(), json!(scalar(name)));
    }
    if let Some(container) = job.get("container") {
        let image = container.get("image").unwrap_or(container);
        data.insert("container".into(), json!(scalar(image)));
    }
    if let Some(Value::Object(services)) = job.get("services") {
        data.insert("services".into(), json!(services.keys().collect::<Vec<_>>()));
        // What each service container runs, so a changed image, port or variable is a change of the job.
        let containers: Map<String, Value> = services
            .iter()
            .map(|(name, service)| {
                let mut container = Map::new();
                if let Some(image) = service.get("image").or_else(|| service.is_string().then_some(service)) {
                    container.insert("image".into(), json!(scalar(image)));
                }
                if let Some(Value::Array(ports)) = service.get("ports") {
                    container.insert("ports".into(), json!(ports.iter().map(scalar).collect::<Vec<_>>()));
                }
                if let Some(Value::Object(env)) = service.get("env") {
                    let env: Map<String, Value> = env.iter().map(|(key, value)| (key.clone(), json!(scalar(value)))).collect();
                    container.insert("env".into(), Value::Object(env));
                }
                (name.clone(), Value::Object(container))
            })
            .collect();
        data.insert("serviceContainers".into(), Value::Object(containers));
    }
    if let Some(uses) = job.get("uses").and_then(Value::as_str) {
        data.insert("uses".into(), json!(uses));
    }
    if let Some(steps) = steps(job.get("steps")) {
        data.insert("steps".into(), steps);
    }
    if let Some(strategy) = matrix::strategy(job.get("strategy"), name, &runs_on) {
        data.insert("matrix".into(), strategy);
    }
    data
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn events_keep_their_filters() {
        assert_eq!(events(&json!("push")), json!([{"event": "push"}]).as_array().unwrap().clone());
        let on = json!({
            "push": {"branches": ["main"], "paths-ignore": [".github"]},
            "schedule": [{"cron": "0 3 * * *"}],
            "workflow_dispatch": {"inputs": {"dry-run": {"type": "boolean"}}},
            "pull_request": null
        });
        assert_eq!(
            Value::Array(events(&on)),
            json!([
                {"event": "pull_request"},
                {"event": "push", "filters": [{"key": "branches", "values": ["main"]}, {"key": "paths-ignore", "values": [".github"]}]},
                {"event": "schedule", "filters": [{"key": "cron", "values": ["0 3 * * *"]}]},
                {"event": "workflow_dispatch", "filters": [{"key": "inputs", "values": ["dry-run"]}]}
            ])
        );
    }

    #[test]
    fn steps_count_actions_by_version_and_commands() {
        let job = json!({"steps": [
            {"uses": "actions/checkout@v4"},
            {"uses": "actions/setup-dotnet@v5", "with": {"dotnet-version": "8.x"}},
            {"uses": "actions/setup-dotnet@v5"},
            {"uses": "./.github/actions/cache"},
            {"uses": "docker://alpine:3.20"},
            {"run": "dotnet build"},
            {"run": "dotnet test"}
        ]});
        assert_eq!(
            details(job.as_object().unwrap())["steps"],
            json!({"actions": [
                {"action": "actions/checkout", "count": 1, "ref": "v4"},
                {"action": "actions/setup-dotnet", "count": 2, "ref": "v5"},
                {"action": "./.github/actions/cache", "count": 1},
                {"action": "docker://alpine:3.20", "count": 1}
            ], "run": 2, "total": 7})
        );
    }

    #[test]
    fn runners_environments_and_containers_read_in_every_form() {
        let job = json!({
            "runs-on": {"group": "large", "labels": ["linux", "x64"]},
            "environment": {"name": "production", "url": "https://example.com"},
            "container": {"image": "node:22"},
            "services": {"redis": {"image": "redis"}, "postgres": {"image": "postgres:15", "ports": [5432], "env": {"POSTGRES_PASSWORD": "postgres"}}},
            "timeout-minutes": 30
        });
        let data = details(job.as_object().unwrap());
        assert_eq!(data["runsOn"], json!(["linux", "x64"]));
        assert_eq!(data["runnerGroup"], "large");
        assert_eq!(data["environment"], "production");
        assert_eq!(data["container"], "node:22");
        assert_eq!(data["services"], json!(["postgres", "redis"]));
        assert_eq!(
            data["serviceContainers"],
            json!({"postgres": {"image": "postgres:15", "ports": ["5432"], "env": {"POSTGRES_PASSWORD": "postgres"}}, "redis": {"image": "redis"}})
        );
        assert_eq!(data["timeoutMinutes"], 30);
    }
}
