//! A sweep's `--since` window: what it means, which of its changes are swept, and how many it held.

use super::{
    Change, MAX_LAST,
    log::{LOG_FORMAT, parse_log},
};
use crate::runtime::Runner;
use anyhow::{Context, Result};
use std::path::Path;

/// The Git date for `--since`: a date as it is (`2026-11-01`, `2026-11-01T12:00:00Z`), or a duration back from now
/// (`6h`, `30d`, `2w`, `3m` for months, `1y`, or the words: `30 days`).
pub fn since(text: &str) -> Result<String> {
    let text = text.trim();
    let date = regex::Regex::new(r"^\d{4}-\d{2}-\d{2}([T ][0-9:.]+(Z|[+-]\d{2}:?\d{2})?)?$").expect("date pattern");
    if date.is_match(text) {
        return Ok(text.to_owned());
    }
    let duration = regex::Regex::new(r"^(\d+)\s*(h|hours?|d|days?|w|weeks?|m|months?|y|years?)$").expect("duration pattern");
    let lower = text.to_ascii_lowercase();
    let captures = duration
        .captures(&lower)
        .with_context(|| format!("--since takes a date (2026-11-01) or a duration (6h, 30d, 2w, 3m, 1y), not {text:?}"))?;
    let unit = match &captures[2][..1] {
        "h" => "hours",
        "d" => "days",
        "w" => "weeks",
        "m" => "months",
        _ => "years",
    };
    Ok(format!("{}.{unit}.ago", &captures[1]))
}

/// A `--since` window, resolved once to the commit time it starts at, so every command that reads it (a sweep, and
/// `adopt` after it) means the same changes however much later it runs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Window {
    /// As given: `30d`, `2026-11-01`.
    pub given: String,
    /// Where it starts, in Unix seconds: commits from then on are in it.
    pub start: i64,
}

impl Window {
    /// Resolves `given` (a date or a duration back from now, see [`since`]) as Git reads it, now.
    pub fn resolve(runner: &Runner, root: &Path, given: &str) -> Result<Self> {
        let date = since(given)?;
        let parsed = runner.git_text(root, &["rev-parse", &format!("--since={date}")])?;
        let start = parsed
            .trim()
            .strip_prefix("--max-age=")
            .and_then(|seconds| seconds.parse::<i64>().ok())
            .with_context(|| format!("Git couldn't read --since {given}"))?;
        Ok(Self {
            given: given.trim().to_owned(),
            start,
        })
    }

    /// Where it starts, in words: `2026-11-05T22:58:02Z (--since 30d)`.
    pub fn describe(&self) -> String {
        format!("{} (--since {})", crate::runtime::utc(self.start), self.given)
    }
}

/// `last` of `changes` (newest first) spaced evenly from the newest to the oldest, all of them when there are no more.
pub fn spread<T>(changes: Vec<T>, last: usize) -> Vec<T> {
    let last = last.clamp(1, MAX_LAST);
    if changes.len() <= last {
        return changes;
    }
    if last == 1 {
        return changes.into_iter().take(1).collect();
    }
    let span = changes.len() - 1;
    let picked: std::collections::BTreeSet<usize> = (0..last).map(|index| (index * span + (last - 1) / 2) / (last - 1)).collect();
    changes
        .into_iter()
        .enumerate()
        .filter(|(index, _)| picked.contains(index))
        .map(|(_, change)| change)
        .collect()
}

/// The changes a window holds: the first-parent commits since it starts, newest first, merges and squashes alike.
/// Hashes only, so a window of any size stays small.
pub(super) fn window(runner: &Runner, root: &Path, since: &Window) -> Result<Vec<String>> {
    let after = format!("--max-age={}", since.start);
    let text = runner.git_text(root, &["rev-list", "--first-parent", "--parents", after.as_str(), "HEAD"])?;
    Ok(with_parents(&text))
}

/// The commits `git rev-list --parents` lists that have a parent to compare with: a root commit (or a shallow clone's
/// first) has none.
pub(super) fn with_parents(text: &str) -> Vec<String> {
    text.lines()
        .filter_map(|line| {
            let mut hashes = line.split(' ');
            let commit = hashes.next().filter(|commit| !commit.is_empty())?;
            hashes.next().is_some().then(|| commit.to_owned())
        })
        .collect()
}

/// `last` changes spaced evenly across the window `since`, chosen from their hashes, then read in full.
pub(super) fn changes(runner: &Runner, root: &Path, last: usize, since: &Window) -> Result<Vec<Change>> {
    let commits = window(runner, root, since)?;
    read(runner, root, &spread(commits, last))
}

/// The changes into `commits`, in their order, each compared with its first parent.
pub(super) fn read(runner: &Runner, root: &Path, commits: &[String]) -> Result<Vec<Change>> {
    if commits.is_empty() {
        return Ok(vec![]);
    }
    // On standard input, so any number fits on a command line.
    let input: String = commits.iter().map(|commit| format!("{commit}\n")).collect();
    let listed = runner.git(
        root,
        &["log", "-z", "--stdin", "--no-walk=unsorted", LOG_FORMAT],
        Some(input.as_bytes()),
        16 * 1024 * 1024,
    )?;
    Ok(parse_log(runner, root, String::from_utf8_lossy(&listed).trim()))
}

/// How each projection sampled the window `since`, for the note that says how sparsely it was swept: up to `last` of
/// the changes it holds, from those that touched each projection's files, people's before bots' ([`super::humans`]).
pub fn window_note(since: &Window, pool: &super::sample::Pool, last: usize) -> String {
    let held = pool.held;
    let changes = if held == 1 { "change" } else { "changes" };
    let read = if pool.commits.len() < held {
        format!(", read at {} spread across them", pool.commits.len())
    } else {
        String::new()
    };
    if held > last {
        format!(
            "Each projection sampled up to {last} of the {held} {changes} since {}, people's changes before bots', spread across those that touched its files{read}",
            since.describe()
        )
    } else {
        format!(
            "Each projection swept those of the {held} {changes} since {} that touched its files",
            since.describe()
        )
    }
}

/// Why fewer than `last` changes were found, when it is because the clone is
/// shallow: its history stops before them.
pub fn shallow_note(runner: &Runner, found: usize, last: usize) -> Option<String> {
    let last = last.clamp(1, MAX_LAST);
    if found >= last {
        return None;
    }
    runner.clone_shape().shallow.then(|| {
        if found == 0 {
            "This is a shallow clone (--depth), so it has no history to sweep. \
             Fetch the history with `git fetch --unshallow`, then sweep again"
                .to_owned()
        } else {
            format!(
                "This is a shallow clone (--depth), so only {found} of the last {last} changes could be swept. \
                 Fetch the full history with `git fetch --unshallow` to sweep them all"
            )
        }
    })
}

/// A partial clone lacks some of the files the swept commits hold, so they are fetched from the remote before their
/// extractors read them: said before the sweep starts, with how to fetch them all at once.
pub fn partial_note(runner: &Runner) -> Option<String> {
    runner.clone_shape().partial.map(|partial| {
        format!(
            "This is a partial clone ({}): the files the swept commits need that it doesn't have are fetched from the remote first, a batch for each commit, which takes longer than reading a full clone: {}",
            partial.setting,
            partial.remedy()
        )
    })
}

/// A shallow clone's history stops early, so a window may reach past it: what to do about it.
pub fn shallow_window_note(runner: &Runner) -> Option<String> {
    runner.clone_shape().shallow.then(|| {
        "This is a shallow clone (--depth), so the --since window may be missing history. \
         Fetch the full history with `git fetch --unshallow` to sweep it all"
            .to_owned()
    })
}
