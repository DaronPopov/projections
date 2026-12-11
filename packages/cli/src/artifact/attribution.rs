//! A comparison's attribution: whether what produced its two extractions
//! differs besides the code ([`projections_engine::attribution`]), recorded as
//! the comparison document's `attribution` and worded as its notices. A
//! difference is the comparison's lead notice, first among them, because it
//! qualifies every change: "The extractor's configuration changed
//! (`rewrite.yml`): these 52 changes may come from it rather than from the
//! code." A side saved before Projections recorded what produced it gets a
//! quieter note, last: unknown, never a difference.
//! `packages/schemas/fixtures/attribution-notices.json` holds these notices to
//! the hosts' (`attributionNotices` in `@githubnext/projections-host`).
//!
//! It works from the two saved extractions alone, so CI's comparisons say it
//! too. Not built yet: where the base can be extracted again (a local run, not
//! `--ci`), extracting it with the head's configuration as well would separate
//! the configuration's changes from the code's rather than only naming them.

use anyhow::{Context, Result, ensure};
use serde_json::Value;

/// At most this many configuration files are named in a notice.
const MAX_NAMED_FILES: usize = 5;
/// A configuration file is named in a notice only when its path is at most this many UTF-8 bytes; longer ones are
/// counted. With [`MAX_NAMED_FILES`], a lead stays well within a comparison notice's 4,096 characters.
const MAX_NAMED_PATH_BYTES: usize = 256;
/// Versions are named in a notice only when each is at most this many UTF-8 bytes.
const MAX_NAMED_VERSION_BYTES: usize = 64;

/// The comparison's `attribution`, which the engine derives from both sides'
/// provenance. `None` when a side's record is malformed, which validation of
/// the extractions has already refused.
pub fn attribution(before: &Value, after: &Value) -> Option<Value> {
    projections_engine::attribution_of(before, after).ok()
}

/// The most differences an attribution lists: one per part.
const MAX_DIFFERENCES: usize = 3;

/// A saved comparison's `attribution`, checked for its shape only, as its
/// schema has it: whatever it says, the comparison's own is derived again from
/// its extractions ([`attribution`]), but a document that doesn't fit its
/// schema isn't valid.
pub fn check_saved_attribution(value: &Value) -> Result<()> {
    super::fields(value, &["status", "differences", "unrecorded"], "attribution")?;
    ensure!(
        value["status"]
            .as_str()
            .is_some_and(|status| ["same", "differs", "unknown"].contains(&status)),
        "attribution.status is same, differs or unknown"
    );
    let differences = value["differences"]
        .as_array()
        .context("attribution.differences must be an array")?;
    ensure!(
        differences.len() <= MAX_DIFFERENCES,
        "attribution.differences lists at most {MAX_DIFFERENCES}"
    );
    for difference in differences {
        check_difference(difference)?;
    }
    let sides = value["unrecorded"].as_array().context("attribution.unrecorded must be an array")?;
    ensure!(
        sides.len() <= 2 && sides.iter().all(|side| side == "before" || side == "after") && (sides.len() < 2 || sides[0] != sides[1]),
        "attribution.unrecorded lists before or after, each once"
    );
    Ok(())
}

/// One saved difference: a `configuration` one's `changed`, `added` and
/// `removed` paths, or an `identity` or `release` one's nonempty `before` and
/// `after`.
fn check_difference(difference: &Value) -> Result<()> {
    match difference["part"].as_str() {
        Some("configuration") => {
            super::fields(difference, &["part", "changed", "added", "removed"], "attribution.differences[]")?;
            for key in ["changed", "added", "removed"] {
                let paths = difference[key]
                    .as_array()
                    .with_context(|| format!("attribution.differences[].{key} must be an array of paths"))?;
                ensure!(
                    paths.iter().all(|path| path
                        .as_str()
                        .is_some_and(|path| !path.is_empty() && path.chars().count() <= MAX_SAVED_PATH)),
                    "attribution.differences[].{key} holds paths of 1-{MAX_SAVED_PATH} characters"
                );
            }
        }
        Some("identity" | "release") => {
            super::fields(difference, &["part", "before", "after"], "attribution.differences[]")?;
            for key in ["before", "after"] {
                super::text(&difference[key], &format!("attribution.differences[].{key}"))?;
            }
        }
        _ => anyhow::bail!("attribution.differences[].part is configuration, identity or release"),
    }
    Ok(())
}

/// The longest path a saved attribution names, as the schema's repository paths are.
const MAX_SAVED_PATH: usize = 1_024;

/// A comparison's attribution notices: the lead, when what produced the
/// extractions differs, and the note, when a side doesn't record it.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct AttributionNotices {
    pub lead: Option<String>,
    pub note: Option<String>,
}

/// The notices for `attribution`, a comparison document's, given how many
/// changes the comparison asks its reviewer to look at (`reviewable`).
pub fn attribution_notices(attribution: &Value, reviewable: usize) -> AttributionNotices {
    let differences = attribution["differences"].as_array().map_or(&[][..], Vec::as_slice);
    let clauses: Vec<String> = differences.iter().filter_map(clause).collect();
    let lead = (!clauses.is_empty()).then(|| lead(&clauses, reviewable));
    let unrecorded: Vec<&str> = attribution["unrecorded"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    AttributionNotices {
        lead,
        note: note(&unrecorded),
    }
}

/// The notices of a comparison document, from its `attribution` and the
/// engine's review of its comparison. None for a document without one.
pub fn document_attribution_notices(document: &Value) -> AttributionNotices {
    let Some(attribution) = document.get("attribution") else {
        return AttributionNotices::default();
    };
    let reviewable = projections_engine::review(&document["comparison"]).map_or(0, |review| review.reviewable);
    attribution_notices(attribution, reviewable)
}

/// A comparison document's notices in the order it shows them: its
/// attribution lead first, since it qualifies every change, then `notices`
/// without its attribution notices, then its note. At most `limit`: past it,
/// the others are cut from the end, never the lead or the note.
pub fn ordered_notices(document: &Value, notices: &[String], limit: usize) -> Vec<String> {
    let AttributionNotices { lead, note } = document_attribution_notices(document);
    let own = |notice: &&String| Some(*notice) == lead.as_ref() || Some(*notice) == note.as_ref();
    let room = limit.saturating_sub(usize::from(lead.is_some()) + usize::from(note.is_some()));
    let others = notices.iter().filter(|notice| !own(notice)).take(room).cloned();
    lead.clone().into_iter().chain(others).chain(note.clone()).collect()
}

/// What one difference says, lowercase, to join with the others.
fn clause(difference: &Value) -> Option<String> {
    match difference["part"].as_str()? {
        "configuration" => Some(format!("the extractor's configuration changed ({})", files(difference))),
        "identity" => Some(format!(
            "the extractor writes IDs differently{}",
            versions("identity version ", difference)
        )),
        "release" => Some(format!(
            "a different Projections release extracted each side{}",
            versions("", difference)
        )),
        _ => None,
    }
}

/// ` (<label>`before` → `after`)`, when both versions are short enough to name
/// ([`MAX_NAMED_VERSION_BYTES`]); nothing otherwise, so a notice stays within a
/// comparison's notice length.
fn versions(label: &str, difference: &Value) -> String {
    let (before, after) = (
        difference["before"].as_str().unwrap_or_default(),
        difference["after"].as_str().unwrap_or_default(),
    );
    if before.len() > MAX_NAMED_VERSION_BYTES || after.len() > MAX_NAMED_VERSION_BYTES {
        return String::new();
    }
    format!(" ({label}{} → {})", crate::runtime::code(before), crate::runtime::code(after))
}

/// The configuration files a difference names, as code, each with how it
/// differs when it isn't simply changed: at most [`MAX_NAMED_FILES`], and only
/// paths of at most [`MAX_NAMED_PATH_BYTES`], so a notice stays within a
/// comparison's notice length; the rest are counted. With none short enough,
/// only how many: `2 files`.
fn files(difference: &Value) -> String {
    let paths = |key: &str| difference[key].as_array().into_iter().flatten().filter_map(Value::as_str);
    let entries: Vec<(&str, &str)> = paths("changed")
        .map(|path| (path, ""))
        .chain(paths("added").map(|path| (path, " added")))
        .chain(paths("removed").map(|path| (path, " removed")))
        .collect();
    let named: Vec<String> = entries
        .iter()
        .filter(|(path, _)| path.len() <= MAX_NAMED_PATH_BYTES)
        .take(MAX_NAMED_FILES)
        .map(|(path, how)| format!("{}{how}", crate::runtime::code(path)))
        .collect();
    let more = entries.len() - named.len();
    match (named.is_empty(), more) {
        (true, 1) => "1 file".to_owned(),
        (true, count) => format!("{count} files"),
        (false, 0) => named.join(", "),
        (false, count) => format!("{} and {count} more", named.join(", ")),
    }
}

/// The lead notice: the clauses, then what they may account for.
fn lead(clauses: &[String], reviewable: usize) -> String {
    let joined = clauses.join("; ");
    let mut sentence = joined[..1].to_uppercase();
    sentence.push_str(&joined[1..]);
    let source = if clauses.len() == 1 { "it" } else { "them" };
    let consequence = match reviewable {
        0 => "no change shows".to_owned(),
        1 => format!("this change may come from {source} rather than from the code"),
        count => format!("these {count} changes may come from {source} rather than from the code"),
    };
    format!("{sentence}: {consequence}.")
}

/// The note for sides saved before Projections recorded what produced them.
fn note(unrecorded: &[&str]) -> Option<String> {
    match unrecorded {
        [] => None,
        [side] => Some(format!(
            "The {side} extraction was saved before Projections recorded what produced it, so whether its configuration or extractor release differs from the other side's is unknown."
        )),
        _ => Some(
            "Both extractions were saved before Projections recorded what produced them, so whether their configuration or extractor release differs is unknown."
                .to_owned(),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_changed_recipe_leads() {
        let attribution = json!({"status": "differs", "unrecorded": [],
            "differences": [{"part": "configuration", "changed": ["rewrite.yml"], "added": [], "removed": []}]});
        assert_eq!(
            attribution_notices(&attribution, 52),
            AttributionNotices {
                lead: Some(
                    "The extractor's configuration changed (`rewrite.yml`): these 52 changes may come from it rather than from the code."
                        .into()
                ),
                note: None
            }
        );
    }

    #[test]
    fn several_parts_join_and_many_files_are_counted() {
        let attribution = json!({"status": "differs", "unrecorded": [], "differences": [
            {"part": "configuration", "changed": ["a", "b", "c", "d"], "added": ["e"], "removed": ["f"]},
            {"part": "release", "before": "0.3.2", "after": "0.3.3"}]});
        assert_eq!(
            attribution_notices(&attribution, 1).lead.unwrap(),
            "The extractor's configuration changed (`a`, `b`, `c`, `d`, `e` added and 1 more); a different Projections release extracted each side (`0.3.2` → `0.3.3`): this change may come from them rather than from the code."
        );
    }

    #[test]
    fn unrecorded_sides_get_a_note_not_a_lead() {
        let attribution = json!({"status": "unknown", "differences": [], "unrecorded": ["before"]});
        let notices = attribution_notices(&attribution, 3);
        assert!(notices.lead.is_none());
        assert!(notices.note.unwrap().starts_with("The before extraction was saved before"));
        let both = json!({"status": "unknown", "differences": [], "unrecorded": ["before", "after"]});
        assert!(attribution_notices(&both, 3).note.unwrap().starts_with("Both extractions"));
    }

    #[test]
    fn a_saved_attribution_must_fit_its_schema() {
        let valid = json!({"status": "differs", "unrecorded": ["before"],
            "differences": [{"part": "configuration", "changed": ["rewrite.yml"], "added": [], "removed": []},
                {"part": "identity", "before": "1", "after": "2"}]});
        assert!(check_saved_attribution(&valid).is_ok());
        let identity = |before: Value, after: Value| json!({"part": "identity", "before": before, "after": after});
        for invalid in [
            json!({"status": "differs", "unrecorded": [], "differences": [identity(json!(null), json!(42))]}),
            json!({"status": "differs", "unrecorded": [], "differences": [{"part": "configuration", "changed": "rewrite.yml", "added": [], "removed": []}]}),
            json!({"status": "differs", "unrecorded": [], "differences": Value::Array(vec![identity(json!("1"), json!("2")); 4])}),
            json!({"status": "maybe", "unrecorded": [], "differences": []}),
            json!({"status": "unknown", "unrecorded": ["before", "before"], "differences": []}),
        ] {
            assert!(check_saved_attribution(&invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn the_same_producer_says_nothing() {
        let attribution = json!({"status": "same", "differences": [], "unrecorded": []});
        assert_eq!(attribution_notices(&attribution, 9), AttributionNotices::default());
    }
}
