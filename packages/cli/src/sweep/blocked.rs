//! Candidates that can't run here, as the sweep's own extractions show: one whose every extraction failed is `blocked`,
//! with its first error, rather than `ready` with a signal. Explore can't predict every setup a candidate needs (a
//! repository's own code generation, a package it never installed), and a candidate no change touched is tried only on
//! changes outside its relevance hints, so without this one whose only extraction failed read as `ready` and `quiet`.
//! It costs no extraction and holds for every ecosystem. `-p <id>` still sweeps one.

use super::signal::{Signal, Tally};
use super::{Results, context, failure_reason};
use serde_json::{Value, json};

/// The status of a candidate whose every extraction failed ([`Signal::Blocked`]).
pub const STATUS: &str = "blocked";

/// The first error of `projection`'s extractions, worded as [`failure_reason`] words a cell's: of a change it sampled by
/// its relevance hints when one failed, else of one outside them; and of one it extracted before one it skipped once it
/// stopped ([`super::stops`]), which only says it stopped.
pub fn first_error<'a>(projection: &str, cells: impl IntoIterator<Item = &'a Value>) -> Option<String> {
    let failed: Vec<&Value> = cells
        .into_iter()
        .filter(|cell| cell["projection"] == projection && cell["status"] == "failed")
        .collect();
    let extracted = |cell: &&&Value| cell["skipped"] != true;
    let hinted = |cell: &&&Value| cell["outsideHints"] != true;
    failed
        .iter()
        .find(|cell| extracted(cell) && hinted(cell))
        .or_else(|| failed.iter().find(extracted))
        .or_else(|| failed.iter().find(hinted))
        .or(failed.first())
        .map(|cell| failure_reason(cell))
}

/// `row`, a ready candidate's, as a blocked one when its `tally` says every extraction failed: its status `blocked`
/// and its `error` the first of them, with no signal. Its counts stay.
pub fn mark<'a>(row: &mut Value, tally: &Tally, cells: impl IntoIterator<Item = &'a Value>) {
    if tally.signal != Signal::Blocked {
        return;
    }
    let id = row["projection"].as_str().unwrap_or_default().to_owned();
    row["status"] = json!(STATUS);
    let error = first_error(&id, cells).unwrap_or_else(|| "every extraction failed".to_owned());
    // The needs explore reported for it, which may be why ([`super::needs::failed_text`]).
    row["error"] = json!(match super::needs::failed_text(row) {
        Some(needs) => format!("{error}. And {needs}"),
        None => error,
    });
    if let Some(object) = row.as_object_mut() {
        object.remove("signal");
    }
}

/// Of `rows`, the ready candidates whose every extraction (of `cells`) failed, with their first errors. How often changes
/// touch them doesn't matter to that.
pub fn among(rows: &[Value], cells: &[Value]) -> Vec<(String, String)> {
    let ready: Vec<String> = rows
        .iter()
        .filter(|row| row["status"] == "ready")
        .filter_map(|row| row["projection"].as_str().map(str::to_owned))
        .collect();
    of(&ready, cells)
}

/// Of `ids`, those whose every extraction (of `cells`) failed, with their first errors: none for one `cells` doesn't
/// hold.
pub fn of(ids: &[String], cells: &[Value]) -> Vec<(String, String)> {
    ids.iter()
        .filter(|id| super::signal::tally(id, cells, None).signal == Signal::Blocked)
        .map(|id| (id.clone(), first_error(id, cells).unwrap_or_default()))
        .collect()
}

/// What a verdict that `id` is blocked holds for ([`super::results::Results::still_blocked`]), as a `sha256:`
/// fingerprint: its working-tree definition (the digest its kept results are kept by), the environment its extractor
/// runs in ([`crate::runtime::Runner::verdict_environment`]), and the needs explore reports for it among `candidates`,
/// which installing what it lacks changes. Failures aren't kept as results, since a changed environment may well
/// succeed; one with all of these unchanged fails the same way. `None` when it can't be prepared.
pub fn fingerprint(runner: &crate::runtime::Runner, id: &str, candidates: &[Value]) -> Option<String> {
    use sha2::{Digest, Sha256};
    let prepared = runner.prepare(id, "working-tree").ok()?;
    let environment = runner.verdict_environment(&prepared.definition).ok()?;
    let needs = candidates
        .iter()
        .find(|candidate| candidate["id"] == id)
        .map_or(Value::Null, |candidate| candidate["needs"].clone());
    let mut hasher = Sha256::new();
    for part in [super::reuse::digest(&prepared), environment, needs.to_string()] {
        hasher.update(part.as_bytes());
        hasher.update(b"\0");
    }
    Some(format!("sha256:{:x}", hasher.finalize()))
}

/// What adopting says of a blocked candidate it skips.
pub fn not_adopted(id: &str, error: &str) -> String {
    format!(
        "{id} isn't adopted: every extraction of it the latest sweep made failed, so it can't run here as proposed. The first error: {error}. Once that's fixed, sweep it again with `projections explore --sweep -p {id}`"
    )
}

/// Of `blocked` (the candidates the latest sweep, whose kept `results` these are, found blocked, with their errors),
/// those whose verdict still holds ([`Results::still_blocked`]): in the definition, environment and needs they have
/// now ([`fingerprint`]), on every one of `changes` `sampling` would sweep them on.
pub fn settled(
    runner: &crate::runtime::Runner,
    results: Option<&Results>,
    blocked: &[(String, String)],
    candidates: &[Value],
    changes: &[super::Change],
    sampling: &super::sample::Sampling,
) -> Vec<String> {
    let Some(results) = results else {
        return Vec::new();
    };
    blocked
        .iter()
        .map(|(id, _)| id)
        .filter(|id| {
            let sample: Vec<&super::Change> = changes.iter().filter(|change| sampling.includes(id, &change.after)).collect();
            fingerprint(runner, id, candidates).is_some_and(|fingerprint| results.still_blocked(id, &fingerprint, &sample).is_some())
        })
        .cloned()
        .collect()
}

/// What adopting says of a blocked candidate it took the latest sweep's verdict on rather than sweeping it again.
pub fn settled_note(id: &str) -> String {
    format!(
        "Every extraction of {id} the latest sweep made failed, and its definition and environment haven't changed since, so it wasn't swept again"
    )
}

/// A blocked candidate's lines in a sweep's text: its first error, what that means, and what it said around it.
pub fn text(id: &str, tally: &Tally, cells: &[Value]) -> String {
    let mut text = format!("  {id}: {STATUS}: {}\n", first_error(id, cells).unwrap_or_default());
    if let Some(note) = super::signal::note(tally) {
        text.push_str(&format!("    {note}\n"));
    }
    let failed = |cell: &&Value| cell["projection"] == id && cell["status"] == "failed";
    if let Some(cell) = cells
        .iter()
        .find(|cell| failed(cell) && cell["skipped"] != true)
        .or_else(|| cells.iter().find(failed))
    {
        for line in context(cell, &failure_reason(cell)) {
            text.push_str(&format!("      {line}\n"));
        }
    }
    text
}
