//! A job's `strategy`: its matrix's dimensions, `include` and `exclude`, expanded into the runs Actions starts, each with
//! its name and runner evaluated where they use the matrix.

use crate::expression::{evaluate, has_expression, matrix_keys};
use serde_json::{Map, Value, json};

/// The most runs a matrix may start (Actions' own limit): a larger one is described but not expanded.
pub const RUN_LIMIT: usize = 256;

/// The job's strategy as data, or `None` when it has no matrix.
pub fn strategy(strategy: Option<&Value>, name: Option<&str>, runs_on: &[String]) -> Option<Value> {
    let strategy = strategy?.as_object()?;
    let matrix = strategy.get("matrix")?;
    let mut out = Map::new();
    if let Some(fail_fast) = strategy.get("fail-fast") {
        out.insert("failFast".into(), fail_fast.clone());
    }
    if let Some(max_parallel) = strategy.get("max-parallel") {
        out.insert("maxParallel".into(), max_parallel.clone());
    }
    let Some(matrix) = matrix.as_object() else {
        // `matrix: ${{ fromJSON(needs.plan.outputs.matrix) }}`: only a run knows it.
        out.insert("expression".into(), Value::String(text(matrix)));
        return Some(Value::Object(out));
    };
    let mut known = true;
    let mut dimensions = vec![];
    for (key, values) in matrix.iter().filter(|(key, _)| *key != "include" && *key != "exclude") {
        match values {
            Value::Array(values) => dimensions.push(json!({"key": key, "values": values})),
            other => {
                known = false;
                dimensions.push(json!({"key": key, "expression": text(other)}));
            }
        }
    }
    out.insert("dimensions".into(), Value::Array(dimensions.clone()));
    let mut entries = |key: &str| -> Vec<Map<String, Value>> {
        match matrix.get(key) {
            None => vec![],
            Some(Value::Array(items)) if items.iter().all(Value::is_object) => {
                out.insert(key.into(), Value::Array(items.clone()));
                items.iter().filter_map(|item| item.as_object().cloned()).collect()
            }
            Some(other) => {
                known = false;
                out.insert(key.into(), Value::String(text(other)));
                vec![]
            }
        }
    };
    let include = entries("include");
    let exclude = entries("exclude");
    if !known {
        return Some(Value::Object(out));
    }
    // An `include` or `exclude` entry matches runs by their values, so one that only a run can evaluate on a dimension
    // (`os: ${{ inputs.os }}`) leaves the runs unknown: describe it rather than guess which it joins or removes.
    let unresolved = [("include", &include), ("exclude", &exclude)]
        .into_iter()
        .find_map(|(which, entries)| {
            entries.iter().find_map(|entry| {
                entry
                    .iter()
                    .filter(|(key, _)| matrix.get(key.as_str()).is_some_and(Value::is_array))
                    .find(|(_, value)| has_expression(&text(value)))
                    .map(|(key, value)| format!("{which}: {key}: {}", text(value)))
            })
        });
    if let Some(unresolved) = unresolved {
        out.insert("unresolved".into(), Value::String(unresolved));
        return Some(Value::Object(out));
    }
    let axes: Vec<(String, Vec<Value>)> = dimensions
        .iter()
        .map(|dimension| {
            (
                dimension["key"].as_str().unwrap().to_owned(),
                dimension["values"].as_array().unwrap().clone(),
            )
        })
        .collect();
    let size = axes.iter().try_fold(1usize, |size, (_, values)| size.checked_mul(values.len()));
    if size.is_none_or(|size| size > RUN_LIMIT) {
        out.insert("exceeds".into(), json!(RUN_LIMIT));
        return Some(Value::Object(out));
    }
    let runs = expand(&axes, &include, &exclude);
    if runs.len() > RUN_LIMIT {
        out.insert("exceeds".into(), json!(RUN_LIMIT));
        return Some(Value::Object(out));
    }
    // The matrix values a run's name spells, in the name's order: what tells its runs apart.
    if let Some(name) = name {
        out.insert("named".into(), json!(matrix_keys(name)));
    }
    let evaluated = runs_on.iter().any(|label| has_expression(label));
    let runs = runs
        .into_iter()
        .map(|(values, added)| {
            let mut run = Map::new();
            if let Some(name) = name {
                run.insert("name".into(), Value::String(evaluate(name, &values)));
            }
            if evaluated {
                run.insert(
                    "runsOn".into(),
                    json!(runs_on.iter().map(|label| evaluate(label, &values)).collect::<Vec<_>>()),
                );
            }
            if added {
                run.insert("added".into(), Value::Bool(true));
            }
            run.insert("values".into(), Value::Object(values));
            Value::Object(run)
        })
        .collect();
    out.insert("runs".into(), Value::Array(runs));
    Some(Value::Object(out))
}

/// Text for a value that isn't the expected list or mapping: a string as it is, anything else as JSON.
fn text(value: &Value) -> String {
    value.as_str().map_or_else(|| value.to_string(), str::to_owned)
}

/// The runs, as Actions expands them: every combination of the dimensions, less the ones an `exclude` entry matches
/// (partially); then each `include` entry joins every combination whose original values it doesn't overwrite, and
/// one that joins none is a run of its own (`true`).
fn expand(
    axes: &[(String, Vec<Value>)],
    include: &[Map<String, Value>],
    exclude: &[Map<String, Value>],
) -> Vec<(Map<String, Value>, bool)> {
    let mut combinations = if axes.is_empty() { vec![] } else { vec![Map::new()] };
    for (key, values) in axes {
        combinations = combinations
            .into_iter()
            .flat_map(|combination| {
                values.iter().map(move |value| {
                    let mut next = combination.clone();
                    next.insert(key.clone(), value.clone());
                    next
                })
            })
            .collect();
    }
    combinations.retain(|combination| {
        !exclude
            .iter()
            .any(|entry| entry.iter().all(|(key, value)| combination.get(key) == Some(value)))
    });
    let original = |key: &str| axes.iter().any(|(axis, _)| axis == key);
    let mut runs: Vec<(Map<String, Value>, bool)> = combinations.into_iter().map(|values| (values, false)).collect();
    let grid = runs.len();
    for entry in include {
        let mut joined = false;
        for (values, _) in runs.iter_mut().take(grid) {
            if entry
                .iter()
                .filter(|(key, _)| original(key))
                .all(|(key, value)| values.get(key) == Some(value))
            {
                for (key, value) in entry {
                    values.insert(key.clone(), value.clone());
                }
                joined = true;
            }
        }
        if !joined {
            runs.push((entry.clone(), true));
        }
    }
    runs
}

#[cfg(test)]
mod tests {
    use super::*;

    fn matrix(value: Value, name: Option<&str>, runs_on: &[&str]) -> Value {
        let runs_on: Vec<String> = runs_on.iter().map(|label| (*label).to_owned()).collect();
        strategy(Some(&value), name, &runs_on).unwrap()
    }

    #[test]
    fn a_grid_expands_with_include_meshing_and_names_evaluated() {
        let strategy = matrix(
            json!({"fail-fast": false, "matrix": {
                "os": ["windows-latest", "ubuntu-latest"],
                "compiler": ["transparent", "background"],
                "include": [{"compiler": "transparent", "label": "fast"}, {"os": "macos-15", "compiler": "background"}],
                "exclude": [{"os": "windows-latest", "compiler": "background"}]
            }}),
            Some("Build on ${{ matrix.os }} ${{ matrix.label }}"),
            &["${{ matrix.os }}"],
        );
        assert_eq!(strategy["failFast"], false);
        let runs = strategy["runs"].as_array().unwrap();
        let names: Vec<_> = runs.iter().map(|run| run["name"].as_str().unwrap()).collect();
        // Dimensions combine in key order (`compiler`, then `os`).
        assert_eq!(
            names,
            [
                "Build on windows-latest fast",
                "Build on ubuntu-latest fast",
                "Build on ubuntu-latest ",
                "Build on macos-15 "
            ]
        );
        assert_eq!(runs[1]["runsOn"], json!(["ubuntu-latest"]));
        assert_eq!(strategy["named"], json!(["os", "label"]));
        assert_eq!(runs[3]["added"], true);
        assert!(runs[0].get("added").is_none());
    }

    #[test]
    fn what_only_a_run_knows_is_described_not_expanded() {
        let dynamic = matrix(json!({"matrix": "${{ fromJSON(needs.plan.outputs.matrix) }}"}), None, &[]);
        assert_eq!(dynamic["expression"], "${{ fromJSON(needs.plan.outputs.matrix) }}");
        let values = matrix(json!({"matrix": {"os": "${{ fromJSON(inputs.oses) }}"}}), None, &[]);
        assert_eq!(values["dimensions"][0]["expression"], "${{ fromJSON(inputs.oses) }}");
        assert!(values.get("runs").is_none());
        let large = matrix(
            json!({"matrix": {"a": (0..20).collect::<Vec<_>>(), "b": (0..20).collect::<Vec<_>>()}}),
            None,
            &[],
        );
        assert_eq!(large["exceeds"], RUN_LIMIT);
        assert!(large.get("runs").is_none());
        let only = matrix(json!({"matrix": {"include": [{"site": "docs"}, {"site": "blog"}]}}), None, &[]);
        assert_eq!(only["runs"].as_array().unwrap().len(), 2);
        assert!(strategy(Some(&json!({"fail-fast": true})), None, &[]).is_none());
    }

    #[test]
    fn an_entry_only_a_run_can_match_leaves_the_runs_unknown() {
        let os = json!(["ubuntu-latest", "windows-latest"]);
        let include = matrix(
            json!({"matrix": {"os": os, "include": [{"os": "${{ inputs.os }}", "x": 1}]}}),
            None,
            &[],
        );
        assert_eq!(include["unresolved"], "include: os: ${{ inputs.os }}");
        assert!(include.get("runs").is_none());
        let exclude = matrix(json!({"matrix": {"os": os, "exclude": [{"os": "${{ inputs.os }}"}]}}), None, &[]);
        assert_eq!(exclude["unresolved"], "exclude: os: ${{ inputs.os }}");
        // A value only an `include` adds matches nothing, so it is carried as written.
        let extra = matrix(
            json!({"matrix": {"os": os, "include": [{"label": "${{ inputs.label }}"}]}}),
            None,
            &[],
        );
        assert_eq!(extra["runs"].as_array().unwrap().len(), 2);
    }
}
