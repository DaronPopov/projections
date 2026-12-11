//! The job graph a GitHub Actions workflow declares: what starts it, its jobs and their `needs`, and what each job runs
//! on, how long it may take, the actions it uses and the runs its matrix expands to.

mod expression;
mod job;
mod matrix;

use anyhow::{Result, bail, ensure};
use projections_extractor_sdk::{
    Context, Descriptor, LabelFormat, Trust, extraction, input, key, label_format, object, parse_yaml, relationship, strings,
};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

pub const ID: &str = "github-actions-jobs";

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: "GitHub Actions jobs",
        description: "Triggers, jobs, needs and matrices declared by a GitHub Actions workflow",
        schema: "dag/v0",
        renderer: "github-actions",
        trust: Trust::None,
        access: projections_extractor_sdk::Access::Files,
        determinism: projections_extractor_sdk::Determinism::Pure,
        inputs: json!({"workflowPath":"GitHub Actions workflow path"}),
        template_inputs: Some(json!({"workflowPath":".github/workflows/ci.yml"})),
        template_execution: None,
        detects: &[".github/workflows/*.yml", ".github/workflows/*.yaml"],
    }
}

pub fn requires_trust(_inputs: &Value) -> bool {
    false
}

/// The files whose changes may change what it shows, given `inputs`: its default relevance hints, globs relative to the
/// project ([`projections_extractor_sdk::relevance`]). Soft: they never limit what it reads.
pub fn relevance(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::*;

    named_or(inputs, &["workflowPath"], under(".", &[".github/workflows/**"]))
}

pub fn collect(cx: &Context) -> Result<Value> {
    let definition = cx.definition();
    let path = input(definition, "workflowPath", None)?;
    let metadata = json!({
        "source":"GitHub Actions workflow declaration","workflow":path,
        "limitations":["Declaration graph only: a matrix expands and its values fill names and runners, but other expressions, reusable workflows' own jobs, conditions and runtime scheduling are not evaluated."]
    });
    // A revision without the workflow (before it was added) has no jobs.
    if !cx.subject_exists(path)? {
        return Ok(extraction("dag/v0", vec![], vec![], Some(metadata)));
    }
    let yaml = cx.read_source(path)?;
    let workflow = parse_yaml(&yaml, path)?;
    let jobs = object(&workflow["jobs"], "workflow.jobs")?;
    ensure!(!jobs.is_empty(), "Workflow {path} declares no jobs");
    let mut needs = BTreeMap::new();
    for (id, job) in jobs {
        object(job, &format!("jobs.{id}"))?;
        let declared = match job.get("needs") {
            None => vec![],
            Some(Value::String(s)) => vec![s.clone()],
            Some(v) => strings(v, &format!("jobs.{id}.needs"))?,
        };
        for dependency in &declared {
            ensure!(
                !dependency.contains("${{"),
                "jobs.{id}.needs uses an expression, which a declared job graph cannot represent"
            );
            ensure!(
                jobs.contains_key(dependency),
                "jobs.{id}.needs names {dependency}, which the workflow does not declare"
            );
        }
        needs.insert(id.as_str(), declared);
    }
    if let Some(cycle) = cycle(&needs) {
        bail!("Workflow jobs form a needs cycle: {}", cycle.join(" → "));
    }
    let evidence = json!([{"kind":"github-actions-workflow","source":path}]);
    let mut entities = vec![];
    let mut relationships = vec![];
    // What starts the workflow: one entity for its events, which starts every job that waits on none.
    let trigger = key(&["trigger", "on"]);
    let events = job::events(workflow.get("on").unwrap_or(&Value::Null));
    if !events.is_empty() {
        let label = events
            .iter()
            .map(|event| event["event"].as_str().unwrap())
            .collect::<Vec<_>>()
            .join(", ");
        let mut data = json!({"events": events});
        if let Some(name) = workflow.get("name").and_then(Value::as_str) {
            data["workflow"] = json!(name);
        }
        entities.push(json!({"id":trigger,"kind":"trigger","label":label,"confidence":"authoritative","evidence":evidence,"data":data}));
    }
    for (id, job) in jobs {
        let job = job.as_object().unwrap();
        // A name that only a run can spell (`Build on ${{ matrix.os }}`) leaves the job's key as its label, as Actions does.
        let name = job
            .get("name")
            .and_then(Value::as_str)
            .filter(|name| !expression::has_expression(name));
        let data = job::details(job);
        let mut entity =
            json!({"id":key(&["job",id]),"kind":"job","label":name.unwrap_or(id),"confidence":"authoritative","evidence":evidence});
        // A name is words its author wrote; a job's key is code, as undeclared.
        if name.is_some() {
            entity = label_format(entity, LabelFormat::Text);
        }
        if !data.is_empty() {
            entity["data"] = Value::Object(data);
        }
        entities.push(entity);
        if needs[id.as_str()].is_empty() && !events.is_empty() {
            let mut edge = relationship("triggers", &trigger, &key(&["job", id]));
            edge["evidence"] = evidence.clone();
            relationships.push(edge);
        }
        for dependency in &needs[id.as_str()] {
            let mut edge = relationship("precedes", &key(&["job", dependency]), &key(&["job", id]));
            edge["evidence"] = evidence.clone();
            relationships.push(edge);
        }
    }
    let mut seen = BTreeSet::new();
    relationships.retain(|edge| seen.insert(edge["id"].as_str().unwrap().to_owned()));
    Ok(extraction("dag/v0", entities, relationships, Some(metadata)))
}

/// One cycle among the jobs' `needs`, as job IDs from its first job back to it.
fn cycle(needs: &BTreeMap<&str, Vec<String>>) -> Option<Vec<String>> {
    #[derive(Clone, Copy, PartialEq)]
    enum State {
        Visiting,
        Done,
    }
    fn visit<'a>(
        job: &'a str,
        needs: &'a BTreeMap<&str, Vec<String>>,
        states: &mut BTreeMap<&'a str, State>,
        path: &mut Vec<&'a str>,
    ) -> Option<Vec<String>> {
        match states.get(job) {
            Some(State::Done) => return None,
            Some(State::Visiting) => {
                let start = path.iter().position(|j| *j == job).unwrap();
                let mut cycle: Vec<String> = path[start..].iter().map(|j| (*j).to_owned()).collect();
                cycle.push(job.to_owned());
                return Some(cycle);
            }
            None => {}
        }
        states.insert(job, State::Visiting);
        path.push(job);
        for dependency in &needs[job] {
            if let Some(cycle) = visit(dependency, needs, states, path) {
                return Some(cycle);
            }
        }
        path.pop();
        states.insert(job, State::Done);
        None
    }
    let mut states = BTreeMap::new();
    needs.keys().find_map(|job| visit(job, needs, &mut states, &mut vec![]))
}
