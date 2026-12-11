//! The latest sweep's results, kept so `adopt` needn't sweep the same changes
//! again for its bookmarks, and knows which candidates it found blocked.
//!
//! `explore --sweep` keeps, per repository, a summary of each cell it found:
//! each pure projection's definition digest and, for every change it extracted
//! both sides of, the cell (its status and counts, never the extractions or
//! comparisons). `adopt` reuses a cell when it was kept by this version of the
//! CLI, for a projection whose definition still has the same digest, on the
//! same change (the same commits before and after). Anything else is swept
//! again: a projection whose definition changed, a change the sweep didn't
//! cover, and a failed extraction, which may well succeed now. Only pure
//! projections' results are kept: an environmental or observed one's
//! extractions also depend on its toolchain, variables and borrowed
//! dependencies, which the kept results don't record, so it is always swept.
//! An environmental one's extractions still come from the persistent
//! extraction cache, which does key them by that environment, so sweeping it
//! again extracts only what changed.
//!
//! The file is `sweeps/<repository>.results.json` under the per-user cache
//! directory, beside the sweep's range ([`super::record`]). Each sweep
//! replaces the results of the projections it swept, keeping the others', so
//! it holds at most [`super::MAX_LAST`] changes for each projection swept. One larger than [`MAX_BYTES`] isn't kept. Removing it
//! is always safe.

use anyhow::{Context, Result};
use serde_json::{Value, json};
use std::{collections::BTreeMap, path::Path};

use super::Change;
use crate::runtime::Runner;

/// The largest results file kept or read.
pub const MAX_BYTES: usize = 16 * 1024 * 1024;

const FORMAT: &str = "projections.sweep-results";

/// The version of the CLI that keeps and reuses results: the one it reports, so a development build (which names its
/// commit) never reuses another build's.
pub fn cli_version() -> &'static str {
    crate::VERSION
}

/// A sweep's kept results.
#[derive(Clone, Debug, Default)]
pub struct Results {
    /// The CLI version that swept them.
    pub cli_version: String,
    /// Each projection's digest and its cells, by ID.
    pub projections: BTreeMap<String, Kept>,
    /// The projections, pure or not, whose every extraction failed when last swept, with their first errors, by the
    /// project (its directory in the repository) they belong to and their ID: `adopt` skips them ([`super::blocked`])
    /// until a sweep of that project finds otherwise. The file is the repository's, so another project's ID is another
    /// candidate.
    pub blocked: BTreeMap<String, BTreeMap<String, String>>,
    /// What each of `blocked` was found blocked in, by project and ID: its definition and environment
    /// ([`super::blocked::fingerprint`]). While they are the same, `adopt` takes the verdict rather than sweeping it
    /// again only to fail the same way ([`Results::still_blocked`]). Files that have none for one (older ones) sweep it.
    pub fingerprints: BTreeMap<String, BTreeMap<String, String>>,
    /// The projections the sweep these were just made from tried, whose `blocked` entries replace older ones. Never
    /// written to the file.
    pub swept: std::collections::BTreeSet<String>,
}

/// Results are the same when what the file keeps is: which projections a sweep just tried isn't kept.
impl PartialEq for Results {
    fn eq(&self, other: &Self) -> bool {
        (&self.cli_version, &self.projections, &self.blocked, &self.fingerprints)
            == (&other.cli_version, &other.projections, &other.blocked, &other.fingerprints)
    }
}

/// One projection's kept results.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Kept {
    pub digest: String,
    /// Cells by `<before>..<after>`.
    pub cells: BTreeMap<String, Value>,
    /// The changes whose cell failed in the sweep these were just made from, which aren't kept: an earlier success on
    /// one of them is out of date, so [`Results::with`] drops it. Never written to the file.
    pub failed: std::collections::BTreeSet<String>,
}

/// Why a projection's results were or weren't reused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Why {
    /// Kept results matched; `reused` says on how many changes.
    Matched,
    /// The latest sweep didn't try it.
    NotSwept,
    /// Its definition's digest differs from the one swept.
    Definition,
    /// Another CLI version swept it.
    Version,
    /// Its extractions depend on the environment it runs in, which kept results don't record.
    Environment,
    /// Its extractions are observations, never reused.
    Observed,
}

/// What a sweep reused for one projection.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Reuse {
    pub projection: String,
    pub why: Why,
    /// Changes whose cell was reused.
    pub reused: usize,
    /// Changes swept, reused or not.
    pub changes: usize,
}

fn change_key(before: &str, after: &str) -> String {
    format!("{before}..{after}")
}

impl Results {
    /// The results of a sweep that just ran: each ready projection's `digests`, and its cells that didn't fail.
    pub fn new(digests: &[(String, String)], cells: &[Value]) -> Self {
        let mut projections: BTreeMap<String, Kept> = digests
            .iter()
            .map(|(id, digest)| {
                (
                    id.clone(),
                    Kept {
                        digest: digest.clone(),
                        ..Kept::default()
                    },
                )
            })
            .collect();
        for cell in cells {
            let (Some(id), Some(before), Some(after)) = (cell["projection"].as_str(), cell["before"].as_str(), cell["after"].as_str())
            else {
                continue;
            };
            let Some(kept) = projections.get_mut(id) else {
                continue;
            };
            if cell["status"] == "failed" {
                kept.failed.insert(change_key(before, after));
            } else {
                kept.cells.insert(change_key(before, after), cell.clone());
            }
        }
        let swept: std::collections::BTreeSet<String> = cells
            .iter()
            .filter_map(|cell| cell["projection"].as_str().map(str::to_owned))
            .collect();
        let ids: Vec<String> = swept.iter().cloned().collect();
        Self {
            cli_version: cli_version().to_owned(),
            projections,
            blocked: BTreeMap::from([(
                crate::project::prefix().to_owned(),
                super::blocked::of(&ids, cells).into_iter().collect(),
            )]),
            fingerprints: BTreeMap::new(),
            swept,
        }
    }

    /// These results with each candidate of this project they found blocked kept by its `fingerprint`, when it has one.
    pub fn fingerprinted(mut self, fingerprint: impl Fn(&str) -> Option<String>) -> Self {
        let found: BTreeMap<String, String> = self
            .blocked_here()
            .into_keys()
            .filter_map(|id| Some((id.clone(), fingerprint(&id)?)))
            .collect();
        if !found.is_empty() {
            self.fingerprints.insert(crate::project::prefix().to_owned(), found);
        }
        self
    }

    /// The first error of `id`, a candidate of this project, when these results found it blocked with the very
    /// `fingerprint` it has now: its definition and environment haven't changed since, so sweeping it again would only
    /// fail the same way.
    pub fn still_blocked(&self, id: &str, fingerprint: &str) -> Option<&String> {
        let project = crate::project::prefix();
        self.fingerprints
            .get(project)
            .and_then(|fingerprints| fingerprints.get(id))
            .filter(|kept| *kept == fingerprint)?;
        self.blocked.get(project)?.get(id)
    }

    /// These results with `newer`'s added: a projection `newer` swept with another definition, or any projection when
    /// another CLI version swept these, takes `newer`'s results alone; otherwise its cells come first and these fill
    /// the rest, up to [`super::MAX_LAST`] changes, so results never outgrow what one sweep keeps. A change whose cell
    /// failed in `newer` keeps none of these, so it is tried again.
    pub fn with(mut self, newer: Self) -> Self {
        if self.cli_version != newer.cli_version {
            return newer;
        }
        for (id, mut kept) in newer.projections {
            if let Some(mine) = self.projections.remove(&id).filter(|mine| mine.digest == kept.digest) {
                for (change, cell) in mine.cells.into_iter().filter(|(change, _)| !kept.failed.contains(change)) {
                    if kept.cells.len() >= super::MAX_LAST {
                        break;
                    }
                    kept.cells.entry(change).or_insert(cell);
                }
            }
            self.projections.insert(id, kept);
        }
        for (project, blocked) in newer.blocked {
            let mine = self.blocked.entry(project.clone()).or_default();
            mine.retain(|id, _| !newer.swept.contains(id));
            mine.extend(blocked);
            // A fingerprint goes with its verdict: one newer swept again has newer's, if any.
            let fingerprints = self.fingerprints.entry(project.clone()).or_default();
            fingerprints.retain(|id, _| !newer.swept.contains(id));
            fingerprints.extend(newer.fingerprints.get(&project).cloned().unwrap_or_default());
        }
        self.blocked.retain(|_, blocked| !blocked.is_empty());
        let blocked = &self.blocked;
        self.fingerprints.retain(|project, fingerprints| {
            fingerprints.retain(|id, _| blocked.get(project).is_some_and(|blocked| blocked.contains_key(id)));
            !fingerprints.is_empty()
        });
        self
    }

    /// The kept cell of `id`, with definition digest `digest`, on `change`, when it can be reused.
    pub fn cell(&self, id: &str, digest: &str, change: &Change) -> Option<&Value> {
        if self.cli_version != cli_version() {
            return None;
        }
        let kept = self.projections.get(id).filter(|kept| kept.digest == digest)?;
        kept.cells.get(&change_key(&change.before, &change.after))
    }

    /// Why `id`, with definition digest `digest`, can or can't reuse these results.
    pub fn why(&self, id: &str, digest: &str) -> Why {
        match self.projections.get(id) {
            _ if self.cli_version != cli_version() => Why::Version,
            None => Why::NotSwept,
            Some(kept) if kept.digest != digest => Why::Definition,
            Some(_) => Why::Matched,
        }
    }

    fn json(&self) -> Value {
        let projections: serde_json::Map<String, Value> = self
            .projections
            .iter()
            .map(|(id, kept)| {
                (
                    id.clone(),
                    json!({"digest": kept.digest, "cells": kept.cells.values().collect::<Vec<_>>()}),
                )
            })
            .collect();
        json!({"format": FORMAT, "version": 0, "cliVersion": self.cli_version, "projections": projections, "blocked": self.blocked,
            "fingerprints": self.fingerprints})
    }

    fn from_json(value: &Value) -> Option<Self> {
        if value["format"] != FORMAT || value["version"] != 0 {
            return None;
        }
        let mut projections = BTreeMap::new();
        for (id, kept) in value["projections"].as_object()? {
            let mut cells = BTreeMap::new();
            for cell in kept["cells"].as_array()? {
                cells.insert(change_key(cell["before"].as_str()?, cell["after"].as_str()?), cell.clone());
            }
            projections.insert(
                id.clone(),
                Kept {
                    digest: kept["digest"].as_str()?.to_owned(),
                    cells,
                    ..Kept::default()
                },
            );
        }
        // Older files have none.
        let by_project = |key: &str| -> BTreeMap<String, BTreeMap<String, String>> {
            value[key]
                .as_object()
                .into_iter()
                .flatten()
                .map(|(project, ids)| {
                    let ids = ids.as_object().into_iter().flatten();
                    (
                        project.clone(),
                        ids.filter_map(|(id, text)| Some((id.clone(), text.as_str()?.to_owned()))).collect(),
                    )
                })
                .collect()
        };
        Some(Self {
            cli_version: value["cliVersion"].as_str()?.to_owned(),
            projections,
            blocked: by_project("blocked"),
            fingerprints: by_project("fingerprints"),
            swept: std::collections::BTreeSet::new(),
        })
    }
}

/// Where this repository's latest sweep results are kept.
fn path(runner: &Runner) -> Option<std::path::PathBuf> {
    super::range::recorded_path(runner).map(|path| path.with_extension("results.json"))
}

/// Keeps a finished sweep's results for `adopt`, replacing the last sweep's.
pub fn keep(runner: &Runner, results: &Results) -> Result<()> {
    path(runner).map_or(Ok(()), |path| keep_at(&path, results))
}

pub(super) fn keep_at(path: &Path, results: &Results) -> Result<()> {
    (|| {
        let text = results.json().to_string();
        let directory = path.parent().unwrap_or(path);
        crate::cache::private_directory(directory)?;
        if text.len() > MAX_BYTES {
            // Too large to keep: no results beat an older sweep's.
            return match std::fs::remove_file(path) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.into()),
                _ => Ok(()),
            };
        }
        let mut file = tempfile::NamedTempFile::new_in(directory)?;
        std::io::Write::write_all(&mut file, text.as_bytes())?;
        crate::replace::replace(file, path)?;
        anyhow::Ok(())
    })()
    .context("Cannot keep this sweep's results, so `adopt` will sweep its changes again")
}

/// This repository's latest sweep results, if any were kept and can be read.
pub fn latest(runner: &Runner) -> Option<Results> {
    latest_at(&path(runner)?)
}

pub(super) fn latest_at(path: &Path) -> Option<Results> {
    let bytes = crate::runtime::read_regular(path, MAX_BYTES).ok()?;
    Results::from_json(&serde_json::from_slice(&bytes).ok()?)
}

/// What a sweep reused, said in a sentence or two; nothing when there were no results to reuse.
pub fn notes(reuse: &[Reuse], results: Option<&Results>) -> Vec<String> {
    let Some(results) = results else {
        return Vec::new();
    };
    if reuse.is_empty() {
        return Vec::new();
    }
    let mut notes = Vec::new();
    if reuse.iter().any(|reuse| reuse.why == Why::Version) {
        notes.push(format!(
            "The latest `explore --sweep` ran with projections {}, not {}, so its results were not reused",
            results.cli_version,
            cli_version()
        ));
    }
    let whole: Vec<&Reuse> = reuse
        .iter()
        .filter(|reuse| reuse.why == Why::Matched && reuse.changes > 0 && reuse.reused == reuse.changes)
        .collect();
    if let Some(first) = whole.first() {
        notes.push(format!(
            "Reused the latest `explore --sweep` results for {} on {}, extracting nothing again",
            whole.iter().map(|reuse| reuse.projection.as_str()).collect::<Vec<_>>().join(", "),
            match first.changes {
                _ if whole.iter().any(|reuse| reuse.changes != first.changes) => "every change each sampled".to_owned(),
                1 => "the 1 change".to_owned(),
                changes => format!("all {changes} changes"),
            }
        ));
    }
    let whole: Vec<&str> = whole.iter().map(|reuse| reuse.projection.as_str()).collect();
    for reuse in reuse.iter().filter(|reuse| !whole.contains(&reuse.projection.as_str())) {
        let id = &reuse.projection;
        notes.push(match reuse.why {
            // No change touched what it reads, so it had nothing to sweep.
            _ if reuse.changes == 0 => continue,
            Why::Matched if reuse.reused > 0 => format!(
                "Reused the latest `explore --sweep` results for {id} on {} of {} changes, and swept the other {}",
                reuse.reused,
                reuse.changes,
                reuse.changes - reuse.reused
            ),
            Why::Matched => format!("The latest `explore --sweep` covered none of these changes for {id}, so it was swept"),
            Why::NotSwept => format!("The latest `explore --sweep` didn't try {id}, so it was swept"),
            Why::Definition => format!("{id}'s definition changed since the latest `explore --sweep`, so it was swept again"),
            Why::Environment => format!(
                "{id} depends on the environment it runs in (its toolchain, variables or dependencies), not only the repository's files, so it was swept again, extracting only what wasn't cached in this same environment"
            ),
            Why::Observed => format!("{id}'s extractions are observations, which are never reused, so it was swept again"),
            Why::Version => continue,
        });
    }
    notes
}

impl Results {
    /// The candidates of this project (`crate::project::prefix`) found blocked, with their first errors.
    pub fn blocked_here(&self) -> BTreeMap<String, String> {
        self.blocked.get(crate::project::prefix()).cloned().unwrap_or_default()
    }
}
