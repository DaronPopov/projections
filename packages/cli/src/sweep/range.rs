//! The range a sweep covered, remembered for `adopt`: how many changes, the `--since` window as the sweep resolved it,
//! and the very changes each projection sampled back from its `HEAD`. A sweep is remembered once it concludes, beside
//! the earlier sweeps' ranges for the projections it didn't sweep, so each projection keeps the range it was last swept
//! across ([`Ranges`]).

use super::{Change, MAX_LAST, Window, sample, window};
use crate::runtime::Runner;
use anyhow::{Context as _, Result};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;

pub use super::ranges::Ranges;

/// Where the latest sweep's range is kept for this repository: the per-user cache, by Git common directory.
pub(super) fn recorded_path(runner: &Runner) -> Option<std::path::PathBuf> {
    let name = crate::extraction_cache::repository_name(&runner.common_directory().ok()?);
    Some(crate::cache::base().ok()?.join("sweeps").join(format!("{name}.json")))
}

/// The range a sweep covered, remembered so `adopt` looks for bookmarks across the same changes: how many, the
/// `--since` window as it was resolved when the sweep ran, the `HEAD` it swept back from, and the changes themselves,
/// with each projection's own sample of them.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Range {
    pub last: usize,
    pub since: Option<Window>,
    pub head: Option<String>,
    /// Each change's commit, in order.
    pub commits: Vec<String>,
    /// The commits each projection sampled, by its ID.
    pub samples: BTreeMap<String, Vec<String>>,
    /// The project (its directory in the repository) whose projections those are: the record is the repository's.
    pub project: String,
}

impl Range {
    /// The range a sweep of `changes` into `head` covered, each projection sampling its changes as `sampling` says.
    pub fn new(last: usize, since: Option<Window>, head: Option<String>, changes: &[Change], sampling: Option<&sample::Sampling>) -> Self {
        Self {
            last,
            since,
            head,
            commits: changes.iter().map(|change| change.after.clone()).collect(),
            samples: sampling.map_or_else(BTreeMap::new, |sampling| {
                sampling
                    .samples
                    .iter()
                    .map(|(id, sample)| (id.clone(), sample.commits.clone()))
                    .collect()
            }),
            project: crate::project::prefix().to_owned(),
        }
    }

    pub(super) fn json(&self) -> Value {
        json!({"last": self.last, "since": self.since.as_ref().map(|window| &window.given),
            "start": self.since.as_ref().map(|window| window.start), "head": self.head, "commits": self.commits,
            "samples": self.samples, "project": self.project})
    }

    pub(super) fn from_json(value: &Value) -> Option<Self> {
        let last = usize::try_from(value["last"].as_u64()?)
            .ok()
            .filter(|last| (1..=MAX_LAST).contains(last))?;
        let since = match (value["since"].as_str(), value["start"].as_i64()) {
            (Some(given), Some(start)) => Some(Window {
                given: given.to_owned(),
                start,
            }),
            // An older record kept the window only as given; it is resolved again.
            (Some(given), None) => Some(Window {
                given: given.to_owned(),
                start: i64::MIN,
            }),
            _ => None,
        };
        let hashes = |value: &Value, most: usize| -> Vec<String> {
            value
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|commit| commit.len() >= 40 && commit.bytes().all(|byte| byte.is_ascii_hexdigit()))
                .map(str::to_owned)
                .take(most)
                .collect()
        };
        let samples = value["samples"]
            .as_object()
            .into_iter()
            .flatten()
            .map(|(id, commits)| (id.clone(), hashes(commits, sample::MAX_SAMPLE)))
            .collect();
        Some(Self {
            last,
            since,
            head: value["head"].as_str().map(str::to_owned),
            commits: hashes(&value["commits"], sample::MAX_POOL),
            samples,
            project: value["project"].as_str().unwrap_or_default().to_owned(),
        })
    }

    /// Which changes `adopt` looks for bookmarks in, given this range: while `HEAD` is the one it swept back from, the
    /// very changes the sweep swept (`exact`); after `HEAD` moved, the latest of the same range, from the window as the
    /// sweep resolved it. Which of the two it is, in words, whether they are the very changes swept, and the window.
    pub fn describe(&self, runner: &Runner, root: &Path) -> Result<(String, bool, Option<Window>)> {
        let window = match &self.since {
            Some(window) if window.start == i64::MIN => Some(Window::resolve(runner, root, &window.given)?),
            other => other.clone(),
        };
        let head = runner.resolve(root, "HEAD").ok();
        let plural = |count: usize| if count == 1 { "change" } else { "changes" };
        if !self.commits.is_empty() && head.is_some() && head == self.head {
            let range = match &window {
                Some(window) => format!(
                    ", since {} (--since {}, resolved when it swept)",
                    crate::runtime::utc(window.start),
                    window.given
                ),
                None => format!(" (--last {})", self.last),
            };
            let count = self.commits.len();
            return Ok((format!("the {count} {} the latest sweep swept{range}", plural(count)), true, window));
        }
        let range = match &window {
            Some(window) => format!(
                "{} {} since {} (--since {}, as the latest sweep resolved it)",
                self.last,
                plural(self.last),
                crate::runtime::utc(window.start),
                window.given
            ),
            None => format!("the last {} {}, as the latest sweep swept", self.last, plural(self.last)),
        };
        let moved = if self.head.is_some() && head != self.head {
            " (HEAD moved since that sweep, so these are its latest changes now)"
        } else {
            ""
        };
        Ok((format!("{range}{moved}"), false, window))
    }
}

/// Remembers the range a sweep that concluded covered, beside the earlier sweeps' ([`Ranges::with`]), so `adopt` looks
/// for each projection's bookmarks across the changes it was last swept on. A sweep goes on without it, but should say
/// why: `adopt` would otherwise use an older range.
pub fn record(runner: &Runner, range: &Range) -> anyhow::Result<()> {
    recorded_path(runner).map_or(Ok(()), |path| record_at(&path, range))
}

/// Adds `range` to the record at `path`, creating its directories, the cache base among them, private whatever the
/// umask.
pub(super) fn record_at(path: &std::path::Path, range: &Range) -> anyhow::Result<()> {
    (|| {
        crate::cache::private_directory(path.parent().unwrap_or(path))?;
        let ranges = recorded_at(path).with(range.clone());
        std::fs::write(path, ranges.json().to_string())?;
        anyhow::Ok(())
    })()
    .context("Cannot record this sweep's range for `adopt`, which will look for bookmarks across an older one")
}

/// The ranges of this repository's sweeps that concluded, if any were recorded.
pub fn recorded(runner: &Runner) -> Ranges {
    recorded_path(runner).map_or_else(Ranges::default, |path| recorded_at(&path))
}

pub(super) fn recorded_at(path: &Path) -> Ranges {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .map_or_else(Ranges::default, |value| Ranges::from_json(&value))
}

/// Whether `adopt`'s `--last` and `--since` ask for the range `range` covered: unset, they do, wherever `HEAD` is now;
/// set, they do when each matches the sweep's (an unset `--last` matching any) and `HEAD` is the one it swept back
/// from, so a relative `--since` that has moved on since still means the very changes it swept. Durations match as
/// written (`30d` and `30 days` alike); dates by when they start, as `resolve` reads them (`2026-11-01T00:00:00Z` and
/// `2026-11-01T00:00:00+00:00` alike).
pub(super) fn asks_for(
    range: &Range,
    last: Option<u16>,
    since: Option<&str>,
    head: Option<&str>,
    resolve: impl Fn(&str) -> Option<i64>,
) -> bool {
    if last.is_none() && since.is_none() {
        return true;
    }
    let same_since = match (since, &range.since) {
        (None, None) => true,
        (Some(given), Some(window)) => match (window::since(given), window::since(&window.given)) {
            (Ok(a), Ok(b)) if a.ends_with(".ago") || b.ends_with(".ago") => a == b,
            (Ok(_), Ok(_)) => {
                let start = Some(window.start)
                    .filter(|start| *start != i64::MIN)
                    .or_else(|| resolve(&window.given));
                start.is_some() && resolve(given) == start
            }
            _ => false,
        },
        _ => false,
    };
    same_since && last.is_none_or(|last| usize::from(last) == range.last) && head.is_some() && range.head.as_deref() == head
}

/// The changes `adopt` looks for bookmarks in, and what it says about them.
pub struct Adopting {
    /// Every change some projection samples, newest first.
    pub changes: Vec<Change>,
    /// Which changes they are, and when a shallow clone's history stops short.
    pub notes: Vec<String>,
    /// Each projection's sample of them.
    pub sampling: sample::Sampling,
    /// The changes they were sampled from, in words: `the last 20 changes`, or with a window `the 1975 changes since
    /// 2026-11-06T00:00:00Z (--since 30d)`.
    pub pool: String,
}

impl Adopting {
    /// The changes `id` sampled, in words ([`sample::Sampling::span`]).
    pub fn span(&self, id: &str) -> String {
        self.sampling.span(id, &self.pool)
    }
}

/// The changes `adopt` looks for bookmarks in for `ids`, given its `--last` and `--since`: unset, or the same as the
/// sweep's that [`Ranges::applying`] picks for them while `HEAD` hasn't moved, each projection's sample of that sweep's range ([`Range::describe`]),
/// the one it swept when it was swept; else each one's sample of the last `last` (20 by default), or of `since`
/// resolved now ([`sample::touching`]). `candidates` and `definitions` say what each projection reads.
pub fn adopt_changes(
    runner: &Runner,
    root: &Path,
    last: Option<u16>,
    since: Option<&str>,
    ids: &[String],
    candidates: &[Value],
    definitions: &[Value],
) -> Result<Adopting> {
    let mut notes = Vec::new();
    let head = runner.resolve(root, "HEAD").ok();
    let chosen = last.is_some() || since.is_some();
    let resolve = |given: &str| Window::resolve(runner, root, given).ok().map(|window| window.start);
    let ranges = recorded(runner);
    let recorded = ranges
        .applying(crate::project::prefix(), ids)
        .filter(|range| asks_for(range, last, since, head.as_deref(), resolve));
    let (last, window, swept) = match &recorded {
        Some(range) => {
            let (which, exact, window) = range.describe(runner, root)?;
            if chosen {
                notes.push(format!("Bookmarks are from {which}"));
            } else if range.last != super::DEFAULT_LAST || range.since.is_some() || !exact {
                notes.push(format!("Bookmarks are from {which}; use --last or --since to choose others"));
            }
            // Samples recorded for another project's projections aren't these, however their IDs match.
            (
                range.last,
                window,
                (exact && range.project == crate::project::prefix()).then_some(&range.samples),
            )
        }
        None => {
            let last = last.map_or(super::DEFAULT_LAST, usize::from);
            let window = since.map(|since| Window::resolve(runner, root, since)).transpose()?;
            (last, window, None)
        }
    };
    let pool = sample::pool(runner, root, last, window.as_ref())?;
    let touched = sample::touching(&pool, ids, candidates, definitions);
    let mut sampling = sample::Sampling::new(&pool, &touched, last);
    // The very changes the sweep sampled for each projection it swept, those outside its relevance hints among them.
    let mut recorded_samples = std::collections::HashSet::new();
    for (id, commits) in swept.into_iter().flatten() {
        if let (Some(sample), Some(touched)) = (sampling.samples.get_mut(id), touched.get(id)) {
            sample.commits.clone_from(commits);
            if sample.outside.is_some() {
                let hits: HashMap<&String, bool> = pool.commits.iter().zip(touched.hits.iter().copied()).collect();
                sample.outside = Some(commits.iter().filter(|commit| hits.get(commit) == Some(&false)).cloned().collect());
            }
            recorded_samples.insert(id.as_str());
        }
    }
    // A projection no change touched has nothing to bookmark, so adopt extracts none of its changes outside its hints;
    // the sweep's own results for them are still read, as one of them may have changed it.
    for (id, sample) in &mut sampling.samples {
        if sample.touching == 0 && !recorded_samples.contains(id.as_str()) {
            sample.commits.clear();
            sample.outside = sample.outside.as_ref().map(|_| Vec::new());
        }
    }
    let mut commits = sampling.commits(&pool);
    for commit in sampling.samples.values().flat_map(|sample| &sample.commits) {
        if !commits.contains(commit) {
            commits.push(commit.clone());
        }
    }
    let changes = window::read(runner, root, &commits)?;
    if recorded.is_none()
        && let Some(window) = &window
    {
        notes.push(format!("Bookmarks are from {} changes since {}", changes.len(), window.describe()));
    }
    notes.extend(match window {
        None => super::shallow_note(runner, pool.commits.len(), last),
        Some(_) => super::shallow_window_note(runner),
    });
    let pool = sample::describe(&pool, window.as_ref());
    Ok(Adopting {
        changes,
        notes,
        sampling,
        pool,
    })
}
