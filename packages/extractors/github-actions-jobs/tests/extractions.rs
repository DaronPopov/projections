//! Golden extractions of the fixtures and the facts a reviewer relies on: triggers, job details and expanded matrices.
//! Regenerate goldens with `PROJECTIONS_UPDATE_GOLDEN=1 cargo test -p projections-extractor-github-actions-jobs`.

use projections_extractor_github_actions_jobs::collect;
use projections_extractor_sdk::testing::{self, golden};
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

/// The case's extraction of `side`, checked against its golden and accepted by the Engine.
fn case(name: &str, side: &str) -> Value {
    let directory = fixtures().join(name);
    let inputs: Value = serde_json::from_str(&fs::read_to_string(directory.join("inputs.json")).unwrap()).unwrap();
    let root = directory.join(side).canonicalize().unwrap();
    let definition = json!({"id": "jobs", "extractor": "github-actions-jobs", "inputs": inputs});
    let extraction = collect(&testing::context(&root, definition)).unwrap();
    golden(&directory.join(format!("{side}.expected.json")), &extraction);
    let request = json!({"version": 0, "operation": "normalize", "extraction": extraction});
    let response = projections_engine::handle(request.to_string().as_bytes());
    assert_eq!(response["ok"], true, "{response}");
    extraction
}

fn entity<'a>(extraction: &'a Value, id: &str) -> &'a Value {
    extraction["entities"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entity| entity["id"] == id)
        .unwrap_or_else(|| panic!("no {id}"))
}

fn edges(extraction: &Value, kind: &str) -> Vec<(String, String)> {
    extraction["relationships"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|edge| edge["kind"] == kind)
        .map(|edge| (edge["from"].as_str().unwrap().to_owned(), edge["to"].as_str().unwrap().to_owned()))
        .collect()
}

#[test]
fn a_matrix_job_expands_into_its_named_runs() {
    let before = case("matrix", "before");
    let after = case("matrix", "after");
    let trigger = entity(&after, "trigger:on");
    assert_eq!(trigger["label"], "pull_request, push");
    assert_eq!(trigger["data"]["workflow"], "Build and test");
    assert_eq!(
        trigger["data"]["events"][1]["filters"][0],
        json!({"key": "branches", "values": ["main", "nightly"]})
    );
    assert_eq!(
        edges(&after, "triggers"),
        [
            ("trigger:on".into(), "job:analyze".into()),
            ("trigger:on".into(), "job:build".into())
        ]
    );
    let build = entity(&after, "job:build");
    // The name only a run can spell leaves the job's key as its label.
    assert_eq!(build["label"], "build");
    let matrix = &build["data"]["matrix"];
    assert_eq!(matrix["failFast"], false);
    assert_eq!(matrix["named"], json!(["os", "label", "compiler"]));
    let runs = matrix["runs"].as_array().unwrap();
    assert_eq!(runs.len(), 6);
    assert_eq!(runs[0]["name"], "Build on windows-latest for 10.0 TransparentCompiler");
    assert_eq!(runs[0]["runsOn"], json!(["windows-latest"]));
    assert_eq!(entity(&before, "job:build")["data"]["matrix"]["runs"].as_array().unwrap().len(), 18);
    assert_eq!(
        build["data"]["steps"]["actions"][1],
        json!({"action": "actions/setup-dotnet", "count": 2, "ref": "v5"})
    );
    assert_eq!(build["data"]["timeoutMinutes"], 40);
}

#[test]
fn a_pipeline_keeps_its_needs_reusable_calls_and_dynamic_matrices() {
    let before = case("pipeline", "before");
    let after = case("pipeline", "after");
    assert_eq!(
        edges(&before, "triggers"),
        [("trigger:on".into(), "job:lint".into()), ("trigger:on".into(), "job:plan".into())]
    );
    assert!(edges(&after, "precedes").contains(&("job:sign".into(), "job:publish".into())));
    let build = entity(&after, "job:build");
    assert_eq!(build["data"]["matrix"]["expression"], Value::Null);
    assert_eq!(
        build["data"]["matrix"]["dimensions"][0]["expression"],
        "${{ fromJSON(needs.plan.outputs.targets) }}"
    );
    assert!(build["data"]["matrix"].get("runs").is_none());
    assert_eq!(entity(&after, "job:test")["data"]["matrix"]["runs"].as_array().unwrap().len(), 7);
    let docs = entity(&after, "job:docs");
    assert_eq!(docs["data"]["uses"], "example/workflows/.github/workflows/docs.yml@v2");
    let publish = entity(&after, "job:publish");
    assert_eq!(publish["data"]["environment"], "production");
    assert_eq!(publish["data"]["if"], "${{ !inputs.dry-run }}");
    assert_eq!(
        entity(&after, "trigger:on")["data"]["events"][1],
        json!({"event": "workflow_dispatch", "filters": [{"key": "inputs", "values": ["dry-run"]}]})
    );
}

#[test]
fn a_matrix_over_one_dimension_moves_to_newer_versions() {
    let before = case("delivery", "before");
    let after = case("delivery", "after");
    let versions = |extraction: &Value| {
        entity(extraction, "job:test")["data"]["matrix"]["runs"]
            .as_array()
            .unwrap()
            .iter()
            .map(|run| run["values"]["node"].clone())
            .collect::<Vec<_>>()
    };
    assert_eq!(versions(&before), [json!(20), json!(22)]);
    assert_eq!(versions(&after), [json!(22), json!(24)]);
    assert!(edges(&after, "precedes").contains(&("job:test".into(), "job:deploy-worker".into())));
}

#[test]
fn a_release_matrix_lists_its_targets_by_include_alone() {
    let runs = |side| {
        case("release", side)["entities"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["id"] == "job:build-release")
            .unwrap()["data"]["matrix"]["runs"]
            .as_array()
            .unwrap()
            .len()
    };
    assert_eq!((runs("before"), runs("after")), (14, 16));
}

#[test]
fn a_wide_workflow_loses_two_of_its_parallel_jobs() {
    let before = case("wide", "before");
    let after = case("wide", "after");
    let jobs = |extraction: &Value| {
        extraction["entities"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|item| item["kind"] == "job")
            .count()
    };
    assert_eq!((jobs(&before), jobs(&after)), (10, 8));
}

#[test]
fn a_workflow_of_many_jobs_gains_one() {
    let jobs = |side| {
        case("many", side)["entities"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|item| item["kind"] == "job")
            .count()
    };
    assert_eq!((jobs("before"), jobs("after")), (21, 22));
}
