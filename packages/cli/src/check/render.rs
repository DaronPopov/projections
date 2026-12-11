//! The renderer checks step: the projection's scenarios rendered in a
//! headless browser, and the image `--png` writes.

use super::{
    budget::{BUDGET_CHECK, RanOut},
    failed,
    projection::{Checker, Rendered},
    scenarios::write_scenarios,
    stage::{Checked, ScenarioChecks, Scenarios, renderer_checks},
    step,
};
use crate::{assets, browser, fixtures, runtime::DefinitionSource, snapshot};
use anyhow::Result;
use serde_json::{Value, json};
use std::{collections::HashMap, fs, path::Path};

impl Checker<'_> {
    /// Runs the renderer checks on the projection's scenarios, then writes `--png`.
    pub(super) async fn render(&self, target: Rendered<'_>, executable: &Path, steps: &mut Vec<Value>) -> Result<()> {
        let directory = tempfile::Builder::new().prefix("projections-check-").tempdir()?;
        let path = match target.document {
            Some(document) => Some(write_scenarios(
                directory.path(),
                &self.root,
                target.definition,
                target.definition["title"].as_str().unwrap_or(target.id),
                target.renderer_name()?,
                document,
                target.comparison,
            )?),
            None => None,
        };
        let sources = target.sources(&self.root, path);
        if sources.is_empty() {
            steps.push(step(
                "render",
                "Renderer checks",
                "fail",
                "The renderer package has no scenarios.json for --scenario to name",
            ));
            return Ok(());
        }
        let loaded = fixtures::load(&sources, target.bundle.as_slice(), "", true, self.runner.trust);
        for error in loaded.errors() {
            steps.push(step("render", "Renderer scenarios", "fail", error));
        }
        let (mut keys, titles, ids) = scenario_keys(&loaded.value, self.options.from.is_some());
        // A scenarios.json scenario with the ID of the check's own (`working-tree`, `head`) can't be named apart.
        let mut shared: Vec<&str> = ids
            .values()
            .filter(|(id, own)| !own && ids.values().any(|(other, mine)| *mine && other == id))
            .map(|(id, _)| id.as_str())
            .collect();
        shared.sort_unstable();
        shared.dedup();
        for id in &shared {
            steps.push(step(
                "render",
                "Renderer scenarios",
                "warn",
                format!("The renderer package's scenarios.json has a scenario {id}, the ID of the check's own; --scenario {id} names the check's, so rename it to check it alone"),
            ));
        }
        if !self.options.scenarios.is_empty() {
            let missing: Vec<&String> = self
                .options
                .scenarios
                .iter()
                .filter(|id| !ids.values().any(|(known, _)| known == *id))
                .collect();
            if !missing.is_empty() {
                let mut known: Vec<&str> = ids.values().map(|(id, _)| id.as_str()).collect();
                known.sort_unstable();
                known.dedup();
                steps.push(step(
                    "render",
                    "Renderer checks",
                    "fail",
                    format!(
                        "No scenario {}: the scenarios are {}",
                        missing.iter().map(|id| id.as_str()).collect::<Vec<_>>().join(", "),
                        known.join(", ")
                    ),
                ));
            }
            keys.retain(|key| {
                ids.get(key)
                    .is_some_and(|(id, own)| self.options.scenarios.contains(id) && (*own || !shared.contains(&id.as_str())))
            });
        }
        let rerun = Rerun {
            projection: target.id,
            trust: self.runner.trust,
            from: self.options.from.as_deref(),
            ids: &ids,
            shared: &shared,
        };
        match renderer_checks(
            Scenarios {
                sources: &sources,
                bundle: target.bundle,
                trust: self.runner.trust,
                keys: &keys,
                checks: &self.options.only,
            },
            (executable, self.options.sandbox),
            &self.browsers,
            self.options.timeout,
            self.options.cancel.clone(),
        )
        .await
        {
            Ok(Checked { scenarios, stopped }) => {
                steps.extend(scenarios.into_iter().map(|checked| checks_step(&titles, &rerun, checked)));
                steps.extend(stopped.map(|error| failed("render", "Renderer checks", &error)));
            }
            Err(error) => steps.push(failed("render", "Renderer checks", &error)),
        }
        match target.document {
            Some(document) => self.png(document, executable, steps).await,
            None => Ok(()),
        }
    }

    /// `--png`: an image of the working tree's extraction, never overwriting a file.
    async fn png(&self, document: &Value, executable: &Path, steps: &mut Vec<Value>) -> Result<()> {
        let Some(png) = &self.options.png else {
            return Ok(());
        };
        if fs::symlink_metadata(png).is_ok() {
            steps.push(step(
                "png",
                "Image",
                "fail",
                format!("{} already exists; images never overwrite files, so name a new one", png.display()),
            ));
            return Ok(());
        }
        let rendered = snapshot::render_with(
            snapshot::Request {
                document: document.clone(),
                definition_revision: Some("working-tree".into()),
                renderer_bundle: None,
                repo: self.root.clone(),
                trust: self.runner.trust,
                definition: DefinitionSource::Base,
                assets: assets::inspector_assets()?.path.clone(),
                mode: None,
                progress: None,
                focus: snapshot::Focus::default(),
                theme: snapshot::Theme::Light,
                frame: snapshot::Frame::Card,
                matte: None,
                width: 1280,
                height: 800,
                scale: 1.0,
                fit_width: false,
                grow: false,
                browser: executable.to_path_buf(),
                transport: browser::Transport::default(),
                sandbox: self.options.sandbox,
                // Never less than the checks' own time, which --png had before it grew with the document.
                timeout: self
                    .options
                    .timeout
                    .unwrap_or_else(|| snapshot::paint_timeout(document).max(super::constants::CHECKS_TIMEOUT)),
                cancel: self.options.cancel.clone(),
            },
            &self.browsers,
        )
        .await;
        // An image the renderer ran out of time on is saved, for a person to see how far it got, and fails the step.
        match rendered.and_then(|rendered| crate::create_file(png, &rendered.png).map(|()| rendered.incomplete)) {
            Ok(None) => steps.push(step("png", "Image", "pass", format!("Wrote {}", png.display()))),
            Ok(Some(reason)) => steps.push(step(
                "png",
                "Image",
                "fail",
                format!("Wrote {}, which is not a complete capture: {reason}", png.display()),
            )),
            Err(error) => steps.push(failed("png", "Image", &error)),
        }
        Ok(())
    }
}

/// Each checked scenario's ID, and whether it is the check's own (the working tree's or HEAD's) or scenarios.json's.
type Ids = HashMap<String, (String, bool)>;

/// The keys of the loaded scenarios that can be checked, and each one's title and the ID `--scenario` names it by.
fn scenario_keys(loaded: &Value, supplied: bool) -> (Vec<String>, HashMap<String, String>, Ids) {
    let mut titles = HashMap::new();
    let mut ids = HashMap::new();
    let keys = loaded["scenarios"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|scenario| scenario["error"].is_null())
        .filter_map(|scenario| {
            let key = scenario["key"].as_str()?.to_owned();
            titles.insert(key.clone(), scenario_title(scenario, supplied));
            ids.insert(
                key.clone(),
                (
                    scenario["id"].as_str().unwrap_or_default().to_owned(),
                    scenario["source"] == "check",
                ),
            );
            Some(key)
        })
        .collect();
    (keys, titles, ids)
}

fn scenario_title(scenario: &Value, supplied: bool) -> String {
    if scenario["source"] != "check" {
        format!("scenarios.json {}", scenario["id"].as_str().unwrap_or_default())
    } else if scenario["id"] == "head" {
        "HEAD → working tree".to_owned()
    } else if supplied {
        "supplied extraction".to_owned()
    } else {
        "working tree".to_owned()
    }
}

/// What a failed scenario's rerun command needs: the projection, whether it ran with trust, the extraction it was
/// given (`--from`), each key's scenario ID and the scenarios.json IDs that are also the check's own.
struct Rerun<'a> {
    projection: &'a str,
    trust: bool,
    from: Option<&'a Path>,
    ids: &'a Ids,
    shared: &'a [&'a str],
}

impl Rerun<'_> {
    /// The command that checks just these failed checks on just this scenario: the supplied extraction again for the
    /// check's own scenario of a `--from` run, and every scenario for one `--scenario` can't name apart.
    fn command(&self, key: &str, failed: &[&str]) -> String {
        let mut command = format!("projections check -p {}", self.projection);
        match (self.ids.get(key), self.from) {
            (Some((_, true)), Some(file)) => command.push_str(&format!(" --from {}", shell_word(&file.display().to_string()))),
            (Some((id, own)), _) if *own || !self.shared.contains(&id.as_str()) => command.push_str(&format!(" --scenario {id}")),
            _ => {}
        }
        for check in failed {
            command.push_str(&format!(" --only {check}"));
        }
        if self.trust {
            command.push_str(" --trust");
        }
        command
    }
}

/// A word a POSIX shell reads as one argument: as it is when no character in it is special, else single-quoted.
pub(crate) fn shell_word(word: &str) -> String {
    if !word.is_empty()
        && word
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "-_./:@%+=,".contains(character))
    {
        word.to_owned()
    } else {
        format!("'{}'", word.replace('\'', "'\\''"))
    }
}

/// One scenario's renderer checks as a step, its failures as details and the command that reruns just them.
fn checks_step(titles: &HashMap<String, String>, rerun: &Rerun<'_>, checked: ScenarioChecks) -> Value {
    let ScenarioChecks { key, checks, ran_out } = checked;
    let key = key.as_str();
    let mut all = checks.as_array().cloned().unwrap_or_default();
    // Ran out of its budget: the checks that finished keep their results, and the one running fails.
    all.extend(ran_out.as_ref().map(RanOut::check));
    let failures = detail_lines(&all, "fail", "");
    // A check whose measurement went unanswered (a busy machine) says nothing about the renderer: a warning to rerun.
    let unanswered = detail_lines(&all, INCONCLUSIVE, "Inconclusive, ");
    // Advisory checks' findings are craft notes: they make the step a warning, never a failure.
    let notes = detail_lines(&all, "advice", "Craft note, ");
    let count = |status: &str| all.iter().filter(|check| check["status"] == status).count();
    let (passed, skipped, advised, inconclusive) = (count("pass"), count("skip"), count("advice"), count(INCONCLUSIVE));
    let scenario = titles.get(key).map_or("working tree", String::as_str);
    let status = scenario_status(!failures.is_empty(), advised + inconclusive > 0);
    let failing = all.len() - passed - skipped - advised - inconclusive;
    let mut summary = format!("{passed} passed, {failing} failed, {skipped} skipped");
    if inconclusive > 0 {
        summary.push_str(&format!(", {inconclusive} inconclusive"));
    }
    if advised > 0 {
        summary.push_str(&format!(", {advised} with craft notes"));
    }
    if let Some(ran_out) = &ran_out {
        summary.push(' ');
        summary.push_str(&ran_out.summary());
    }
    let mut value = step("render", &format!("Renderer checks, {scenario}"), status, summary);
    let details = [failures.as_slice(), unanswered.as_slice(), notes.as_slice()].concat();
    if !details.is_empty() {
        value["details"] = json!(details);
    }
    let again: Vec<&str> = all
        .iter()
        .filter(|check| check["status"] == "fail" || check["status"] == INCONCLUSIVE)
        .filter_map(|check| check["id"].as_str())
        .filter(|id| *id != BUDGET_CHECK)
        .collect();
    if !again.is_empty() {
        value["rerun"] = json!(rerun.command(key, &again));
    }
    value["checks"] = Value::Array(all);
    value
}

/// A check's status when its measurement went unanswered ([`checks_step`]).
const INCONCLUSIVE: &str = "inconclusive";

/// Each detail of `checks` of `status`, as `{prefix}{title}: {detail}`.
fn detail_lines(checks: &[Value], status: &str, prefix: &str) -> Vec<String> {
    checks
        .iter()
        .filter(|check| check["status"] == status)
        .flat_map(|check| {
            let title = check["title"].as_str().unwrap_or_default();
            check["details"]
                .as_array()
                .into_iter()
                .flatten()
                .map(move |detail| format!("{prefix}{title}: {}", detail.as_str().unwrap_or_default()))
        })
        .collect()
}

/// A scenario's step status: `fail` when a check failed, else `warn` when one left notes or was inconclusive.
fn scenario_status(failed: bool, noted: bool) -> &'static str {
    match (failed, noted) {
        (true, _) => "fail",
        (false, true) => "warn",
        (false, false) => "pass",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failed_scenario_says_how_to_rerun_just_its_failed_checks() {
        let ids = HashMap::from([
            ("check/head".to_owned(), ("head".to_owned(), true)),
            ("check/working-tree".to_owned(), ("working-tree".to_owned(), true)),
            ("cards/head".to_owned(), ("head".to_owned(), false)),
        ]);
        let rerun = Rerun {
            projection: "access-map",
            trust: true,
            from: None,
            ids: &ids,
            shared: &["head"],
        };
        let checks = json!([
            {"id": "opens-fitted", "title": "Opens fitted", "status": "fail", "details": ["cut"]},
            {"id": "palette", "title": "Colors", "status": "pass", "details": []},
            {"id": "spacing", "title": "Spacing", "status": "fail", "details": ["off"]},
        ]);
        let finished = |checks: Value| ScenarioChecks {
            key: "check/head".into(),
            checks,
            ran_out: None,
        };
        let step = checks_step(&HashMap::new(), &rerun, finished(checks));
        assert_eq!(
            step["rerun"],
            "projections check -p access-map --scenario head --only opens-fitted --only spacing --trust"
        );
        let passed = checks_step(&HashMap::new(), &rerun, finished(json!([{"id": "palette", "status": "pass"}])));
        assert!(passed.get("rerun").is_none());
        // An advisory check's findings warn, as craft notes, and never fail the step.
        let advised = checks_step(
            &HashMap::new(),
            &rerun,
            finished(json!([
                {"id": "palette", "title": "Colors", "status": "pass", "details": []},
                {"id": "chip-density", "title": "Chips used sparingly", "status": "advice", "details": ["dense"]},
            ])),
        );
        assert_eq!(advised["status"], "warn");
        assert_eq!(advised["details"], json!(["Craft note, Chips used sparingly: dense"]));
        assert!(advised.get("rerun").is_none());
        // A measurement the renderer didn't answer in time warns as inconclusive, never fails, and is rerun.
        let unanswered = checks_step(
            &HashMap::new(),
            &rerun,
            finished(json!([
                {"id": "palette", "title": "Colors", "status": "pass", "details": []},
                {"id": "stage-overflow", "title": "No horizontal overflow at desktop and gallery widths", "status": "inconclusive",
                 "details": ["The check probe didn't answer settle within 10 s"]},
            ])),
        );
        assert_eq!(unanswered["status"], "warn");
        assert_eq!(unanswered["message"], "1 passed, 0 failed, 0 skipped, 1 inconclusive");
        assert_eq!(
            unanswered["details"],
            json!(["Inconclusive, No horizontal overflow at desktop and gallery widths: The check probe didn't answer settle within 10 s"])
        );
        assert_eq!(
            unanswered["rerun"],
            "projections check -p access-map --scenario head --only stage-overflow --trust"
        );
        // A scenario whose budget ran out keeps what finished, fails the running check, and reruns just it.
        let ran_out = checks_step(
            &HashMap::new(),
            &rerun,
            ScenarioChecks {
                key: "check/head".into(),
                checks: json!([{"id": "palette", "title": "Colors", "status": "pass", "details": []}]),
                ran_out: Some(RanOut {
                    budget: super::super::budget::Budget::Measured,
                    first_render: Some(std::time::Duration::from_millis(1_600)),
                    running: Some((
                        "relationships".into(),
                        "Relationships drawn".into(),
                        std::time::Duration::from_secs(41),
                    )),
                }),
            },
        );
        assert_eq!(ran_out["status"], "fail");
        assert_eq!(
            ran_out["message"],
            "1 passed, 1 failed, 0 skipped before the budget (120 s, the least) ran out; the checks after it weren't run"
        );
        assert_eq!(
            ran_out["rerun"],
            "projections check -p access-map --scenario head --only relationships --trust"
        );
        // A scenarios.json scenario --scenario can't name apart reruns every scenario.
        assert_eq!(
            rerun.command("cards/head", &["palette"]),
            "projections check -p access-map --only palette --trust"
        );
        // A supplied extraction is checked again, not the working tree.
        let supplied = Rerun {
            from: Some(Path::new("edited.json")),
            ..rerun
        };
        assert_eq!(
            supplied.command("check/working-tree", &["palette"]),
            "projections check -p access-map --from edited.json --only palette --trust"
        );
        assert_eq!(shell_word("fixtures/edited extraction.json"), "'fixtures/edited extraction.json'");
        assert_eq!(shell_word("it's.json"), r"'it'\''s.json'");
    }
}
