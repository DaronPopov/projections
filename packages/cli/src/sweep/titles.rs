//! What a change is called: the pull request it merged, and its title.

use super::Change;
use crate::runtime::Runner;
use std::path::Path;

/// The pull request a change's subject says it merged: a merge commit's
/// subject as GitHub writes it (`Merge pull request #123 from …`) or as a merge
/// of GitHub's pull ref writes it (`Merge remote-tracking branch
/// 'upstream/pull/123'`), or the `(#123)` GitHub appends to a squash merge's
/// (whose title may itself read `Merge pull request …`). Any other `#123` in a
/// title, or branch name, names an issue or another pull request, not this change.
pub(super) fn number(subject: &str, merge: bool) -> Option<u64> {
    let digits = |text: &str| -> Option<u64> {
        (!text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit()))
            .then(|| text.parse().ok())
            .flatten()
    };
    if merge {
        if let Some(rest) = subject.strip_prefix("Merge pull request #") {
            return digits(rest.split_once(' ').map_or(rest, |(number, _)| number));
        }
        // Exactly `<remote>/pull/<N>`, then nothing or ` into <branch>`.
        if let Some((branch, rest)) = subject
            .strip_prefix("Merge remote-tracking branch '")
            .and_then(|rest| rest.split_once('\''))
            && (rest.is_empty() || rest.starts_with(" into "))
            && let Some((remote, pull)) = branch.split_once('/')
            && !remote.is_empty()
            && let Some(number) = pull.strip_prefix("pull/")
        {
            return digits(number);
        }
    }
    digits(subject.trim_end().strip_suffix(')')?.rsplit_once("(#")?.1)
}

/// A change's title: a merged pull request's own title (the merge commit body's
/// first line, as GitHub writes it), else for a merge that says no more than
/// what it merged, the subject of the commit it merged in (`second`, its second
/// parent's), else the subject.
pub(super) fn title(subject: &str, body: &str, merge: bool, second: impl FnOnce() -> Option<String>) -> String {
    let first = body.lines().map(str::trim).find(|line| !line.is_empty());
    match first {
        Some(line) if subject.starts_with("Merge pull request #") || subject.starts_with("Merge branch ") => line.to_owned(),
        // Only the subjects Git and GitHub write for a merge; a merge titled in words keeps its title.
        _ if merge
            && ["Merge branch '", "Merge remote-tracking branch '", "Merge pull request #"]
                .iter()
                .any(|prefix| subject.starts_with(prefix)) =>
        {
            second()
                .map(|subject| subject.trim().to_owned())
                .filter(|subject| !subject.is_empty())
                .unwrap_or_else(|| subject.to_owned())
        }
        _ => subject.to_owned(),
    }
}

/// A merge revision's title, as a sweep titles the change it makes (see
/// [`title`]); `None` for a revision that isn't a merge.
pub fn merge_title(runner: &Runner, root: &Path, reference: &str) -> Option<String> {
    let record = runner
        .git_text(root, &["log", "-1", "--format=%P%x09%s%x09%b", "--end-of-options", reference, "--"])
        .ok()?;
    let mut parts = record.splitn(3, '\t');
    let (parents, subject, body) = (parts.next()?, parts.next()?, parts.next().unwrap_or_default());
    let second = parents.split_whitespace().nth(1)?.to_owned();
    Some(title(subject.trim(), body, true, || subject_of(runner, root, &second)))
}

/// A commit's subject.
pub(super) fn subject_of(runner: &Runner, root: &Path, commit: &str) -> Option<String> {
    runner
        .git_text(root, &["log", "-1", "--format=%s", "--end-of-options", commit, "--"])
        .ok()
}

/// Returns a note when `changes` has at least two commits and none was merged
/// with a pull request number (a squash merge's `(#N)`, see `number`),
/// explaining that the branch looks rebase-merged (or takes direct pushes) and
/// each change is one commit rather than one pull request.
pub fn history_note(changes: &[Change]) -> Option<String> {
    let commits = changes.len();
    (commits > 1 && changes.iter().all(|change| change.kind == "commit" && change.number.is_none())).then(|| {
        format!(
            "None of these {commits} commits ends with the pull request that merged it (`(#N)`), so this branch looks \
             rebase-merged (or takes direct pushes). \
             Each change is one commit rather than one pull request, labelled by its commit: a pull request of several commits \
             is swept commit by commit"
        )
    })
}
