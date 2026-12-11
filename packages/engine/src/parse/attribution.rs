//! Reading what extraction documents record of what produced them into the
//! typed [`crate::attribution`] model, and writing its result back: the
//! `attribute` operation's boundary. It reads only each side's
//! `provenance.extractor` and `provenance.configuration`, so a host can send
//! them trimmed.

use super::fields::{array, object, optional, text};
use crate::attribution::{Attribution, Difference, Producer, Record, attribute};
use crate::{Failure, fail, pointer};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

/// A string array's members, each nonblank and listed once.
fn strings(value: &Value, path: &str) -> Result<BTreeSet<String>, Failure> {
    let mut set = BTreeSet::new();
    for (index, item) in array(value, path)?.iter().enumerate() {
        let at = format!("{path}/{index}");
        if !set.insert(text(item, &at, true)?.to_owned()) {
            return Err(fail("duplicate-entry", &at, "Listed twice"));
        }
    }
    Ok(set)
}

/// `provenance.configuration`: its declared globs and each file's path and digest.
fn configuration(value: &Value, path: &str) -> Result<(BTreeSet<String>, BTreeMap<String, String>), Failure> {
    object(value, path)?;
    let declared = strings(&value["declared"], &pointer(path, "declared"))?;
    let files_path = pointer(path, "files");
    let mut files = BTreeMap::new();
    for (index, file) in array(&value["files"], &files_path)?.iter().enumerate() {
        let at = format!("{files_path}/{index}");
        object(file, &at)?;
        let file_path = text(&file["path"], &pointer(&at, "path"), true)?;
        let digest = text(&file["sha256"], &pointer(&at, "sha256"), true)?;
        if files.insert(file_path.to_owned(), digest.to_owned()).is_some() {
            return Err(fail("duplicate-entry", &pointer(&at, "path"), "Listed twice"));
        }
    }
    Ok((declared, files))
}

/// One side's [`Producer`], from its `provenance` at `path`: a side without
/// `configuration` was saved before Projections recorded it.
pub(crate) fn producer(value: &Value, path: &str) -> Result<Producer, Failure> {
    let provenance_path = pointer(path, "provenance");
    let provenance = &value["provenance"];
    object(provenance, &provenance_path)?;
    let extractor_path = pointer(&provenance_path, "extractor");
    let extractor = &provenance["extractor"];
    object(extractor, &extractor_path)?;
    let identity = text(&extractor["version"], &pointer(&extractor_path, "version"), true)?.to_owned();
    let release = optional(extractor, "release", &extractor_path, |release, at| {
        text(release, at, true).map(str::to_owned)
    })?;
    let record = optional(provenance, "configuration", &provenance_path, configuration)?.map(|(declared, configuration)| Record {
        release,
        declared,
        configuration,
    });
    Ok(Producer { identity, record })
}

/// The JSON of one difference, as a saved comparison's `attribution.differences` holds it.
fn difference(difference: &Difference) -> Value {
    match difference {
        Difference::Configuration { changed, added, removed } => {
            json!({"part": difference.part(), "changed": changed, "added": added, "removed": removed})
        }
        Difference::Identity { before, after } | Difference::Release { before, after } => {
            json!({"part": difference.part(), "before": before, "after": after})
        }
    }
}

/// An [`Attribution`] as a saved comparison's `attribution`.
pub fn attribution_json(attribution: &Attribution) -> Value {
    json!({
        "status": attribution.status().name(),
        "differences": attribution.differences.iter().map(difference).collect::<Vec<_>>(),
        "unrecorded": attribution.unrecorded.iter().map(|side| side.name()).collect::<Vec<_>>(),
    })
}

/// What differs between what produced extraction documents `before` and
/// `after` ([`crate::attribution::attribute`]), as JSON. Fails when a side's
/// extractor or configuration record is malformed.
pub fn attribution(before: &Value, after: &Value) -> Result<Value, Failure> {
    Ok(attribution_json(&attribute(
        &producer(before, "/before")?,
        &producer(after, "/after")?,
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn side(version: &str, configuration: Option<Value>) -> Value {
        let mut provenance = json!({"extractor": {"id": "openrewrite-data-tables", "version": version, "release": "0.4.0"}});
        if let Some(configuration) = configuration {
            provenance["configuration"] = configuration;
        }
        json!({"provenance": provenance})
    }

    #[test]
    fn reads_and_writes_a_changed_recipe() {
        let record = |digest: &str| json!({"declared": ["rewrite.yml"], "files": [{"path": "rewrite.yml", "sha256": digest}]});
        let result = attribution(&side("1", Some(record("a"))), &side("1", Some(record("b")))).unwrap();
        assert_eq!(
            result,
            json!({"status": "differs", "differences": [{"part": "configuration", "changed": ["rewrite.yml"], "added": [], "removed": []}],
                "unrecorded": []})
        );
    }

    #[test]
    fn declarations_are_read_so_a_newly_declared_file_isnt_new() {
        let record = |declared: Value, files: Value| side("1", Some(json!({"declared": declared, "files": files})));
        let recipe = json!([{"path": "rewrite.yml", "sha256": "a"}]);
        let added = attribution(
            &record(json!(["rewrite.yml"]), json!([])),
            &record(json!(["rewrite.yml"]), recipe.clone()),
        )
        .unwrap();
        assert_eq!(added["differences"][0]["added"], json!(["rewrite.yml"]));
        let declared = attribution(&record(json!([]), json!([])), &record(json!(["rewrite.yml"]), recipe)).unwrap();
        assert_eq!(declared["status"], "same");
        let blank = attribution(&record(json!([" "]), json!([])), &record(json!([]), json!([]))).unwrap_err();
        assert_eq!(blank[0].path, "/before/provenance/configuration/declared/0");
    }

    #[test]
    fn a_side_without_a_configuration_record_is_unrecorded() {
        let recorded = side("1", Some(json!({"declared": [], "files": []})));
        let result = attribution(&side("1", None), &recorded).unwrap();
        assert_eq!(result, json!({"status": "unknown", "differences": [], "unrecorded": ["before"]}));
    }

    #[test]
    fn malformed_records_fail_at_their_pointer() {
        let duplicate = side(
            "1",
            Some(json!({"declared": [], "files": [{"path": "a", "sha256": "x"}, {"path": "a", "sha256": "y"}]})),
        );
        let failure = attribution(&duplicate, &duplicate).unwrap_err();
        assert_eq!(failure[0].path, "/before/provenance/configuration/files/1/path");
        let failure = attribution(&json!({"provenance": {"extractor": {}}}), &duplicate).unwrap_err();
        assert_eq!(failure[0].path, "/before/provenance/extractor/version");
    }
}
