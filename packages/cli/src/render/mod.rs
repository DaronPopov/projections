//! Plain-text renderings of extractions and comparisons. They read in order
//! without color, layout or symbols, so they work in any terminal and with
//! screen readers.

pub mod labels;

use crate::runtime::short;
use labels::{Labels, describe};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write;

fn items(extraction: &Value, collection: &str) -> Vec<Value> {
    extraction[collection].as_array().cloned().unwrap_or_default()
}

fn text(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}

fn plural(count: usize, one: &str, many: &str) -> String {
    format!("{count} {}", if count == 1 { one } else { many })
}

/// Describes a saved extraction's revision, such as "commit 1a2b3c4d5e6f".
pub fn revision(document: &Value) -> String {
    let revision = &document["provenance"]["revision"];
    let commit = short(text(&revision["commit"]));
    if revision["kind"] == "working-tree" {
        if revision["dirty"] == true {
            format!("the working tree (uncommitted changes on {commit})")
        } else {
            format!("the working tree (no changes from {commit})")
        }
    } else {
        format!("commit {commit}")
    }
}

pub(crate) fn heading(document: &Value) -> String {
    let projection = &document["projection"];
    let title = text(&projection["title"]);
    let id = text(&projection["id"]);
    if title == id {
        format!("Projection {id}")
    } else {
        format!("{title} (projection {id})")
    }
}

/// Entities grouped by kind, each followed by its outgoing relationships.
pub fn extraction(document: &Value) -> String {
    let extraction = &document["extraction"];
    let entities = items(extraction, "entities");
    let relationships = items(extraction, "relationships");
    let labels = Labels::new(extraction);
    let mut out = String::new();
    let _ = writeln!(out, "{}", heading(document));
    match document["provenance"]["limitations"][0]
        .as_str()
        .filter(|limitation| limitation.starts_with("Supplied as extractor output"))
    {
        Some(limitation) => {
            let _ = writeln!(out, "{limitation}");
        }
        None => {
            let _ = writeln!(out, "Showing {}.", revision(document));
        }
    }
    let _ = writeln!(
        out,
        "{}, {} ({}).",
        plural(entities.len(), "entity", "entities"),
        plural(relationships.len(), "relationship", "relationships"),
        text(&extraction["schema"])
    );
    if let Some(notice) = crate::artifact::missing_input_notice(document) {
        let _ = writeln!(out, "Note: {notice}");
    }
    let mut outgoing: HashMap<&str, Vec<&Value>> = HashMap::new();
    for relationship in &relationships {
        outgoing.entry(text(&relationship["from"])).or_default().push(relationship);
    }
    let mut kinds: BTreeMap<&str, Vec<&Value>> = BTreeMap::new();
    for entity in &entities {
        kinds.entry(text(&entity["kind"])).or_default().push(entity);
    }
    for (kind, members) in kinds {
        let _ = writeln!(out, "\n{kind} ({}):", members.len());
        for entity in members {
            let id = text(&entity["id"]);
            let _ = writeln!(out, "  {}", labels.entity(id));
            for relationship in outgoing.remove(id).unwrap_or_default() {
                let name = relationship["label"].as_str().unwrap_or_else(|| text(&relationship["kind"]));
                let _ = writeln!(out, "    {name} {}", labels.entity(text(&relationship["to"])));
            }
        }
    }
    let mut rest: Vec<&Value> = outgoing.into_values().flatten().collect();
    if !rest.is_empty() {
        rest.sort_by_key(|relationship| text(&relationship["id"]).to_owned());
        let _ = writeln!(out, "\nOther relationships ({}):", rest.len());
        for relationship in rest {
            let _ = writeln!(out, "  {}", labels.relationship(relationship));
        }
    }
    // An absent subject's note already says why it shows nothing.
    if entities.is_empty() && relationships.is_empty() && !crate::artifact::subject_absent(document) {
        let _ = writeln!(out, "\nThe extraction is empty.");
    }
    out
}

/// The longest a [`shown_path`] is, in characters: two of them and their commits stay well inside a comparison
/// notice's 4096.
const SHOWN_PATH: usize = 240;

/// `path` as given, or for a longer one its end after `…`, which keeps its file name: at most [`SHOWN_PATH`]
/// characters.
pub fn shown_path(path: &std::path::Path) -> String {
    let text = path.display().to_string();
    let count = text.chars().count();
    if count <= SHOWN_PATH {
        return text;
    }
    let tail: String = text.chars().skip(count - (SHOWN_PATH - 1)).collect();
    format!("…{tail}")
}

/// A side of a comparison read from a file (`compare --before-extraction`):
/// the file as given, and the commit it was extracted from when the extraction
/// records one, such as "before.json (extracted from commit 1a2b3c4d5e6f)".
/// Extractor output supplied with `-p` records only the definition's revision,
/// so it is named by its file alone.
pub fn saved_side(file: &str, document: &Value) -> String {
    let provenance = &document["provenance"];
    let supplied = provenance["limitations"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|limitation| text(limitation).starts_with("Supplied as extractor output"));
    let revision = &provenance["revision"];
    let commit = short(text(&revision["commit"]));
    if supplied {
        format!("{file} (extractor output)")
    } else if commit.is_empty() {
        file.to_owned()
    } else if revision["kind"] != "working-tree" {
        format!("{file} (extracted from commit {commit})")
    } else if revision["dirty"] == true {
        format!("{file} (extracted from uncommitted changes on {commit})")
    } else {
        format!("{file} (extracted from the working tree at {commit})")
    }
}

/// Steps in presentation order, each with its changes and summaries.
pub fn comparison(document: &Value, notices: &[String]) -> String {
    comparison_of(document, notices, None)
}

/// [`comparison`], with each side named as given (see [`saved_side`]) rather
/// than by the revision its provenance records.
pub fn comparison_of(document: &Value, notices: &[String], sides: Option<(&str, &str)>) -> String {
    let (before, after) = (&document["before"], &document["after"]);
    let comparison = &document["comparison"];
    let changes = comparison["changes"].as_array().cloned().unwrap_or_default();
    let steps = comparison["steps"].as_array().cloned().unwrap_or_default();
    let mut out = String::new();
    let _ = writeln!(out, "{}", heading(before));
    match sides {
        Some((was, now)) => {
            let _ = writeln!(out, "Comparing {was} with {now}.");
        }
        None => {
            let _ = writeln!(out, "Comparing {} with {}.", revision(before), revision(after));
        }
    }
    let comparator = &document["comparator"];
    let _ = writeln!(
        out,
        "Comparator: {}. Definition: {}.",
        text(&comparator["id"]),
        text(&before["provenance"]["definitionDigest"])
    );
    // What produced the extractions, when it differs besides the code, qualifies every change: it leads, whether or not
    // the caller's notices hold it.
    for notice in crate::artifact::ordered_notices(document, notices, usize::MAX) {
        let _ = writeln!(out, "Note: {notice}");
    }
    // A change that adds or removes what the projection describes changes every item: said once, not counted.
    let presence = crate::artifact::presence_summary(document);
    if changes.is_empty() {
        let _ = writeln!(out, "\n{}", presence.as_deref().unwrap_or("No changes."));
        return out;
    }
    if let Some(presence) = presence {
        let _ = writeln!(out, "{presence}");
    } else {
        write_counts(&mut out, &changes, steps.len());
    }
    let by_id: HashMap<&str, &Value> = changes.iter().map(|change| (text(&change["id"]), change)).collect();
    for (index, step) in steps.iter().enumerate() {
        let mut title = format!("\nStep {} of {}", index + 1, steps.len());
        if let Some(kind) = step["kind"].as_str() {
            let _ = write!(title, " ({kind})");
        }
        if let Some(summary) = step["summary"].as_str() {
            let _ = write!(title, ": {summary}");
        }
        let _ = writeln!(out, "{title}");
        for id in step["changes"].as_array().into_iter().flatten() {
            if let Some(change) = by_id.get(text(id)) {
                let _ = writeln!(out, "  {}", describe(change, &before["extraction"], &after["extraction"]));
            }
        }
    }
    out
}

/// A comparison's changes counted by status: `3 changes in 2 steps: 2 added, 1 removed.`
fn write_counts(out: &mut String, changes: &[Value], steps: usize) {
    let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
    for change in changes {
        *counts.entry(text(&change["status"])).or_default() += 1;
    }
    let summary = ["added", "removed", "modified", "unchanged"]
        .iter()
        .filter_map(|status| {
            counts.get(status).map(|count| {
                if *status == "unchanged" {
                    format!("{count} renamed without other changes")
                } else {
                    format!("{count} {status}")
                }
            })
        })
        .collect::<Vec<_>>()
        .join(", ");
    let _ = writeln!(
        out,
        "{} in {}: {summary}.",
        plural(changes.len(), "change", "changes"),
        plural(steps, "step", "steps")
    );
}

/// Each result of a batch, separated by headings.
pub fn batch(document: &Value) -> String {
    let mut out = String::new();
    let results = document["results"].as_array().cloned().unwrap_or_default();
    for (index, result) in results.iter().enumerate() {
        if index > 0 {
            out.push('\n');
        }
        let _ = writeln!(out, "== {} ==", text(&result["id"]));
        let notices: Vec<String> = result["notices"]
            .as_array()
            .map(|values| values.iter().map(|value| text(value).to_owned()).collect())
            .unwrap_or_default();
        if result["status"] == "error" {
            for diagnostic in result["diagnostics"].as_array().into_iter().flatten() {
                let _ = writeln!(out, "Error: {}", text(&diagnostic["message"]));
            }
        } else if let Some(document) = result.get("comparison") {
            out.push_str(&comparison(document, &notices));
        } else if let Some(document) = result.get("extraction") {
            for notice in &notices {
                let _ = writeln!(out, "Note: {notice}");
            }
            out.push_str(&extraction(document));
        }
        out.push_str(&crate::verification::batch_item(result));
    }
    let failed = document["failed"].as_u64().unwrap_or_default();
    let _ = writeln!(
        out,
        "\n{} of {} succeeded.",
        results.len() as u64 - failed,
        plural(results.len(), "projection", "projections")
    );
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_saved_side_is_its_file_and_the_commit_it_was_extracted_from() {
        let commit = "1a2b3c4d5e6f1a2b3c4d5e6f1a2b3c4d5e6f1a2b";
        let saved = |revision: Value| json!({"provenance": {"revision": revision}});
        assert_eq!(
            saved_side("a.json", &saved(json!({"kind": "commit", "commit": commit}))),
            "a.json (extracted from commit 1a2b3c4d5e6f)"
        );
        assert_eq!(
            saved_side(
                "clean.json",
                &saved(json!({"kind": "working-tree", "commit": commit, "dirty": false}))
            ),
            "clean.json (extracted from the working tree at 1a2b3c4d5e6f)"
        );
        assert_eq!(
            saved_side(
                "dirty.json",
                &saved(json!({"kind": "working-tree", "commit": commit, "dirty": true}))
            ),
            "dirty.json (extracted from uncommitted changes on 1a2b3c4d5e6f)"
        );
        assert_eq!(saved_side("bare.json", &json!({})), "bare.json");
        let supplied = json!({"provenance": {"revision": {"kind": "working-tree", "commit": commit, "dirty": true},
            "limitations": ["Supplied as extractor output in raw.json; no extractor ran, so the revision names only the definition's."]}});
        assert_eq!(saved_side("raw.json", &supplied), "raw.json (extractor output)");
    }

    #[test]
    fn a_long_path_is_shown_by_its_end() {
        assert_eq!(shown_path(std::path::Path::new("saved/a.json")), "saved/a.json");
        let long = format!("{}/before.json", "deep/".repeat(200));
        let shown = shown_path(std::path::Path::new(&long));
        assert_eq!(shown.chars().count(), SHOWN_PATH);
        assert!(shown.starts_with('…') && shown.ends_with("/before.json"), "{shown}");
    }
}
