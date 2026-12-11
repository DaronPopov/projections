//! Attribution: whether what produced two extractions differs besides the code
//! they describe. Each saved extraction records what produced it in its
//! provenance: the extractor's identity version (always), and, since
//! Projections recorded them, the release that ran a built-in extractor and the
//! digests of the repository files its definition declares as configuration
//! (an OpenRewrite recipe, a `tsconfig.json`). A change to one of those reads
//! exactly like a change to the code, so a comparison names it. The definition
//! and the extractor's and comparator's declared sources need no rule here:
//! [`crate::pairing`] refuses to compare extractions whose definition or
//! definition digest differ.
//!
//! A side saved before Projections recorded its configuration and release is
//! unrecorded: what it doesn't record is unknown, never a difference. The CLI
//! and hosts read it from here (the `attribute` operation, `engine.attribute`);
//! `packages/schemas/fixtures/attribution-notices.json` holds the cases.

use std::collections::{BTreeMap, BTreeSet};

/// What one extraction records of what produced it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Producer {
    /// The extractor's identity version (`provenance.extractor.version`).
    pub identity: String,
    /// What it records since Projections recorded it; `None` for an extraction
    /// saved earlier.
    pub record: Option<Record>,
}

/// The parts of a [`Producer`] only newer extractions record.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Record {
    /// The Projections release that ran a built-in extractor; `None` for a
    /// command extractor, whose code the definition digest covers.
    pub release: Option<String>,
    /// The configuration globs that applied, repository-relative.
    pub declared: BTreeSet<String>,
    /// Each configuration file's repository path and digest.
    pub configuration: BTreeMap<String, String>,
}

/// A comparison's side.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Side {
    Before,
    After,
}

impl Side {
    pub fn name(self) -> &'static str {
        match self {
            Side::Before => "before",
            Side::After => "after",
        }
    }
}

/// One part of what produced the extractions that differs between them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Difference {
    /// Configuration files whose digests differ, and those only one side recorded.
    Configuration {
        changed: Vec<String>,
        added: Vec<String>,
        removed: Vec<String>,
    },
    /// The extractor writes IDs differently: items may show as removed and added without changing.
    Identity { before: String, after: String },
    /// Different releases ran the built-in extractor.
    Release { before: String, after: String },
}

impl Difference {
    /// The part's name, as the `part` of a saved comparison's difference.
    pub fn part(&self) -> &'static str {
        match self {
            Difference::Configuration { .. } => "configuration",
            Difference::Identity { .. } => "identity",
            Difference::Release { .. } => "release",
        }
    }
}

/// Whether what produced two extractions differs besides the code.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    /// Everything both sides record agrees, and both record everything.
    Same,
    /// Something differs.
    Differs,
    /// Nothing recorded differs, but a side is unrecorded, so something may.
    Unknown,
}

impl Status {
    pub fn name(self) -> &'static str {
        match self {
            Status::Same => "same",
            Status::Differs => "differs",
            Status::Unknown => "unknown",
        }
    }
}

/// What differs between what produced two extractions, and which sides don't
/// record it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attribution {
    /// At most one per part, in the order configuration, identity, release.
    pub differences: Vec<Difference>,
    /// The sides saved before Projections recorded configuration and release.
    pub unrecorded: Vec<Side>,
}

impl Attribution {
    /// `Differs` with any difference, else `Unknown` with an unrecorded side, else `Same`.
    pub fn status(&self) -> Status {
        if !self.differences.is_empty() {
            Status::Differs
        } else if !self.unrecorded.is_empty() {
            Status::Unknown
        } else {
            Status::Same
        }
    }
}

/// Configuration files differ when a path both record has two digests, or,
/// when both sides declared the same globs, only one side records it. Sides
/// that declared different globs may record different files only because of
/// that (a definition that starts declaring `rewrite.yml` doesn't make the
/// recipe new), so then only digests are compared.
fn configuration(before: &Record, after: &Record) -> Option<Difference> {
    let (old, new) = (&before.configuration, &after.configuration);
    let changed: Vec<String> = old
        .iter()
        .filter(|(path, digest)| new.get(*path).is_some_and(|other| other != *digest))
        .map(|(path, _)| path.clone())
        .collect();
    let declarations_agree = before.declared == after.declared;
    let only = |one: &BTreeMap<String, String>, other: &BTreeMap<String, String>| -> Vec<String> {
        if !declarations_agree {
            return Vec::new();
        }
        one.keys().filter(|path| !other.contains_key(*path)).cloned().collect()
    };
    let (added, removed) = (only(new, old), only(old, new));
    (!changed.is_empty() || !added.is_empty() || !removed.is_empty()).then_some(Difference::Configuration { changed, added, removed })
}

/// Identity versions differ: every extraction records one, so it is never unknown.
fn identity(before: &Producer, after: &Producer) -> Option<Difference> {
    (before.identity != after.identity).then(|| Difference::Identity {
        before: before.identity.clone(),
        after: after.identity.clone(),
    })
}

/// Releases differ when both sides name one: a command extractor names none,
/// and its code is the definition digest's to compare.
fn release(before: &Record, after: &Record) -> Option<Difference> {
    match (&before.release, &after.release) {
        (Some(old), Some(new)) if old != new => Some(Difference::Release {
            before: old.clone(),
            after: new.clone(),
        }),
        _ => None,
    }
}

/// What differs between what produced `before` and `after`. The parts only
/// newer extractions record are compared only when both record them.
pub fn attribute(before: &Producer, after: &Producer) -> Attribution {
    let recorded = before.record.as_ref().zip(after.record.as_ref());
    let differences = [
        recorded.and_then(|(old, new)| configuration(old, new)),
        identity(before, after),
        recorded.and_then(|(old, new)| release(old, new)),
    ]
    .into_iter()
    .flatten()
    .collect();
    let unrecorded = [(Side::Before, before), (Side::After, after)]
        .into_iter()
        .filter(|(_, producer)| producer.record.is_none())
        .map(|(side, _)| side)
        .collect();
    Attribution { differences, unrecorded }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn producer(identity: &str, release: Option<&str>, files: &[(&str, &str)]) -> Producer {
        Producer {
            identity: identity.into(),
            record: Some(Record {
                release: release.map(Into::into),
                declared: ["**/*.yml".to_owned()].into(),
                configuration: files.iter().map(|(path, digest)| ((*path).into(), (*digest).into())).collect(),
            }),
        }
    }

    fn unrecorded(identity: &str) -> Producer {
        Producer {
            identity: identity.into(),
            record: None,
        }
    }

    #[test]
    fn equal_records_are_the_same() {
        let side = producer("1", Some("0.4.0"), &[("rewrite.yml", "a")]);
        let attribution = attribute(&side, &side);
        assert_eq!(attribution.status(), Status::Same);
        assert!(attribution.differences.is_empty() && attribution.unrecorded.is_empty());
    }

    #[test]
    fn a_changed_recipe_is_a_configuration_difference() {
        let before = producer("1", Some("0.4.0"), &[("rewrite.yml", "a"), ("pom.xml", "p")]);
        let after = producer("1", Some("0.4.0"), &[("rewrite.yml", "b"), ("pom.xml", "p")]);
        assert_eq!(
            attribute(&before, &after).differences,
            [Difference::Configuration {
                changed: vec!["rewrite.yml".into()],
                added: vec![],
                removed: vec![]
            }]
        );
    }

    #[test]
    fn configuration_one_side_records_is_added_or_removed() {
        let before = producer("1", None, &[("old.yml", "a")]);
        let after = producer("1", None, &[("new.yml", "a")]);
        assert_eq!(
            attribute(&before, &after).differences,
            [Difference::Configuration {
                changed: vec![],
                added: vec!["new.yml".into()],
                removed: vec!["old.yml".into()]
            }]
        );
    }

    #[test]
    fn a_file_only_one_side_records_differs_alone() {
        let (none, recipe) = (producer("1", None, &[]), producer("1", None, &[("rewrite.yml", "a")]));
        let only = |changed: &[&str], added: &[&str], removed: &[&str]| {
            let owned = |paths: &[&str]| paths.iter().map(|path| (*path).to_owned()).collect();
            vec![Difference::Configuration {
                changed: owned(changed),
                added: owned(added),
                removed: owned(removed),
            }]
        };
        assert_eq!(attribute(&none, &recipe).differences, only(&[], &["rewrite.yml"], &[]));
        assert_eq!(attribute(&recipe, &none).differences, only(&[], &[], &["rewrite.yml"]));
    }

    #[test]
    fn files_a_new_declaration_matches_are_not_new() {
        let before = producer("1", None, &[("pom.xml", "p")]);
        let mut after = producer("1", None, &[("pom.xml", "p"), ("rewrite.yml", "a")]);
        after.record.as_mut().unwrap().declared.insert("rewrite.yml".into());
        assert_eq!(attribute(&before, &after).status(), Status::Same);
        after.record.as_mut().unwrap().configuration.insert("pom.xml".into(), "q".into());
        assert_eq!(
            attribute(&before, &after).differences,
            [Difference::Configuration {
                changed: vec!["pom.xml".into()],
                added: vec![],
                removed: vec![]
            }]
        );
    }

    #[test]
    fn identity_and_release_differences_follow_configuration_in_order() {
        let before = producer("1", Some("0.3.2"), &[("rewrite.yml", "a")]);
        let after = producer("2", Some("0.3.3"), &[("rewrite.yml", "b")]);
        let parts: Vec<&str> = attribute(&before, &after).differences.iter().map(Difference::part).collect();
        assert_eq!(parts, ["configuration", "identity", "release"]);
    }

    #[test]
    fn a_command_extractor_has_no_release_to_differ() {
        let before = producer("unversioned", None, &[]);
        let after = producer("unversioned", None, &[]);
        assert_eq!(attribute(&before, &after).status(), Status::Same);
    }

    #[test]
    fn an_unrecorded_side_is_unknown_never_a_difference() {
        let recorded = producer("1", Some("0.4.0"), &[("rewrite.yml", "a")]);
        for (before, after, sides) in [
            (unrecorded("1"), recorded.clone(), vec![Side::Before]),
            (recorded.clone(), unrecorded("1"), vec![Side::After]),
            (unrecorded("1"), unrecorded("1"), vec![Side::Before, Side::After]),
        ] {
            let attribution = attribute(&before, &after);
            assert_eq!(attribution.status(), Status::Unknown);
            assert!(attribution.differences.is_empty());
            assert_eq!(attribution.unrecorded, sides);
        }
    }

    #[test]
    fn identity_versions_differ_even_when_a_side_is_unrecorded() {
        let attribution = attribute(&unrecorded("1"), &producer("2", Some("0.4.0"), &[]));
        assert_eq!(attribution.status(), Status::Differs);
        assert_eq!(
            attribution.differences,
            [Difference::Identity {
                before: "1".into(),
                after: "2".into()
            }]
        );
        assert_eq!(attribution.unrecorded, [Side::Before]);
    }
}
