//! Stopping a projection that keeps failing, in a sweep that stops early: once its extractor timed out on
//! [`CONSECUTIVE_TIMEOUTS`] consecutive revisions, or failed the same way (for the same reason) on
//! [`CONSECUTIVE_FAILURES`] consecutive ones, its remaining revisions are skipped rather than extracted only to fail
//! again. One that stopped on timeouts has its row reported again, as `timedOut`, when the sweep ends; one that stopped
//! on repeated failures is said in a note ([`Stops::notes`]), and each revision it skipped says why.
//!
//! Revisions are consecutive among those the projection extracts, by their order ([`Stops::failed`]'s `index`), so a
//! revision it extracted in between, or hasn't finished, breaks a run.

use super::{CONSECUTIVE_FAILURES, CONSECUTIVE_TIMEOUTS};
use crate::runtime::Prepared;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    sync::Mutex,
};

/// Each projection's failures in one sweep, to stop one that keeps failing.
pub(super) struct Stops {
    /// Whether a projection that keeps failing has its other revisions skipped.
    enabled: bool,
    /// Each projection's failures, by projection.
    projections: Mutex<HashMap<String, Projection>>,
}

/// One projection's failures in a sweep that stops early.
#[derive(Default)]
struct Projection {
    /// The revisions, by index, its extraction timed out on.
    revisions: BTreeSet<usize>,
    /// Why it first timed out.
    first: Option<String>,
    /// Whether it timed out on [`CONSECUTIVE_TIMEOUTS`] consecutive revisions, so the rest are skipped.
    stopped: bool,
    /// The revisions, by index, its extraction failed on without timing out, each with why.
    failures: BTreeMap<usize, String>,
    /// Why it failed on [`CONSECUTIVE_FAILURES`] consecutive revisions, the same each time, so the rest are skipped.
    repeated: Option<String>,
    /// Revisions skipped once it stopped.
    skipped: BTreeSet<String>,
}

impl Projection {
    fn stopped(&self) -> bool {
        self.stopped || self.repeated.is_some()
    }
}

impl Stops {
    pub(super) fn new(enabled: bool) -> Self {
        Self {
            enabled,
            projections: Mutex::new(HashMap::new()),
        }
    }

    /// Records that `id` failed to extract the `index`th of its revisions with `error`, described by `failure`,
    /// stopping it if its extractor timed out and that makes [`CONSECUTIVE_TIMEOUTS`] consecutive revisions, or it
    /// failed otherwise for the same reason ([`same_reason`]) as on the revisions just before or after, making
    /// [`CONSECUTIVE_FAILURES`].
    pub(super) fn failed(&self, id: &str, index: usize, error: &anyhow::Error, failure: &Value) {
        if !self.enabled {
            return;
        }
        let mut projections = self.projections.lock().unwrap();
        let projection = projections.entry(id.to_owned()).or_default();
        if !extractor_timed_out(error) {
            let reason = same_reason(failure);
            projection.failures.insert(index, reason.clone());
            let same: BTreeSet<usize> = projection
                .failures
                .iter()
                .filter(|(_, other)| **other == reason)
                .map(|(index, _)| *index)
                .collect();
            if projection.repeated.is_none() && consecutive(&same, index) >= CONSECUTIVE_FAILURES {
                projection.repeated = Some(reason);
            }
            return;
        }
        projection.revisions.insert(index);
        projection
            .first
            .get_or_insert_with(|| failure["error"].as_str().unwrap_or_default().to_owned());
        projection.stopped |= consecutive(&projection.revisions, index) >= CONSECUTIVE_TIMEOUTS;
    }

    /// The failure to record for `id` at `commit` when `id` stopped, counting `commit` as skipped; `None` when it
    /// didn't stop.
    pub(super) fn skip(&self, id: &str, commit: &str) -> Option<Value> {
        let mut projections = self.projections.lock().unwrap();
        let projection = projections.get_mut(id).filter(|projection| projection.stopped())?;
        projection.skipped.insert(commit.to_owned());
        let error = match &projection.repeated {
            Some(reason) if !projection.stopped => {
                format!("Skipped: it failed the same way on {CONSECUTIVE_FAILURES} consecutive revisions before this one: {reason}")
            }
            _ => format!("Skipped: it timed out on {CONSECUTIVE_TIMEOUTS} consecutive revisions before this one"),
        };
        Some(json!({"error": error, "skipped": true}))
    }

    /// Reports the row of each projection that stopped on timeouts again, as `timedOut`.
    pub(super) fn report(&self, prepared: &[(String, Prepared)], on_row: &(dyn Fn(Value) + Sync)) {
        let projections = self.projections.lock().unwrap();
        for (id, definition) in prepared {
            let Some(projection) = projections.get(id).filter(|projection| projection.stopped) else {
                continue;
            };
            let skipped = projection.skipped.len();
            on_row(json!({
                "projection": id, "status": "timedOut",
                "requiresTrust": crate::extractors::requires_trust(&definition.definition),
                "timeouts": projection.revisions.len(), "skipped": skipped,
                "error": format!(
                    "It timed out on {CONSECUTIVE_TIMEOUTS} consecutive revisions, so its other {skipped} {} skipped. The first: {}",
                    if skipped == 1 { "was" } else { "were" },
                    projection.first.as_deref().unwrap_or_default()
                ),
            }));
        }
    }

    /// What the sweep says of each projection (in `prepared`'s order) that stopped on repeated failures, and skipped
    /// any revisions for it: how many, and why.
    pub(super) fn notes(&self, prepared: &[(String, Prepared)]) -> Vec<String> {
        let projections = self.projections.lock().unwrap();
        prepared
            .iter()
            .filter_map(|(id, _)| {
                let projection = projections.get(id).filter(|projection| !projection.stopped)?;
                let reason = projection.repeated.as_deref()?;
                let skipped = projection.skipped.len();
                (skipped > 0).then(|| {
                    format!(
                        "{id} failed the same way on {CONSECUTIVE_FAILURES} consecutive revisions, so the sweep skipped its other {skipped}: {reason}"
                    )
                })
            })
            .collect()
    }
}

/// What makes two failures the same, for [`CONSECUTIVE_FAILURES`]: the reason a summary gives (the extractor's own
/// words, chosen from its stderr), else the runner's error. Neither names the revision or where it was materialized.
pub(super) fn same_reason(failure: &Value) -> String {
    failure["reason"]
        .as_str()
        .or_else(|| failure["error"].as_str())
        .unwrap_or_default()
        .to_owned()
}

/// Records `row` in `rows`, replacing an earlier row for its projection: a
/// projection that stopped on timeouts is reported again, as `timedOut`.
pub fn keep_row(rows: &Mutex<Vec<Value>>, row: Value) {
    let mut rows = rows.lock().unwrap();
    rows.retain(|kept| kept["projection"] != row["projection"]);
    rows.push(row);
}

/// Warns on stderr of each projection in `rows` that stopped on timeouts.
pub fn warn_timed_out(rows: &[Value]) {
    for row in rows.iter().filter(|row| row["status"] == "timedOut") {
        eprintln!(
            "projections: warning: {} timed out on {CONSECUTIVE_TIMEOUTS} consecutive revisions, so the sweep skipped its other {}: raise its execution.timeoutMs to sweep it",
            row["projection"].as_str().unwrap_or_default(),
            row["skipped"]
        );
    }
}

/// Whether an extraction failed because its extractor ran past its
/// `execution.timeoutMs`, not because Git, which has its own deadline, did
/// while materializing the revision.
pub(super) fn extractor_timed_out(error: &anyhow::Error) -> bool {
    error
        .chain()
        .filter_map(|cause| cause.downcast_ref::<crate::runtime::ProcessFailure>())
        .any(|failure| failure.timed_out() && !failure.is_git())
}

/// Why a change failed when either of its revisions did: the first failure,
/// marked `skipped` when either revision was skipped (workers finish
/// revisions out of order, so one side can time out and the other be skipped).
pub(super) fn either(before: Option<Value>, after: Option<Value>) -> Value {
    let skipped = [&before, &after]
        .into_iter()
        .any(|failure| failure.as_ref().is_some_and(|failure| failure["skipped"] == true));
    let mut failure = before.or(after).unwrap_or_else(|| json!({"error": "Not extracted"}));
    if skipped {
        failure["skipped"] = json!(true);
    }
    failure
}

/// How many consecutive revisions in `revisions` run through `index`.
pub(super) fn consecutive(revisions: &BTreeSet<usize>, index: usize) -> usize {
    if !revisions.contains(&index) {
        return 0;
    }
    let before = (1..=index).take_while(|step| revisions.contains(&(index - step))).count();
    let after = (1..).take_while(|step| revisions.contains(&(index + step))).count();
    before + 1 + after
}
