//! The capture readiness rule: when the snapshot page may be captured. The page marks itself `ready`
//! (`data-projections-snapshot`) once every shown pane's renderer has acknowledged painting what it was asked at the
//! size its frame has now (the Inspector's `snapshotReadiness`, and the host's `paintedAtFrameSize`), naming the page
//! viewport its frames were painted for (`data-projections-snapshot-viewport`, `WIDTHxHEIGHT` CSS px). A capture that
//! sizes the page takes only a mark for the viewport it set: a mark from before a resize, or one the page hasn't
//! replaced yet, says nothing about the drawing at the new size, which a renderer slow to redraw (a large graph on a
//! busy machine) can show only seconds later. Nothing waits a fixed time or a fixed number of tries for it: the page
//! is read until it says it is ready at the size, or failed. A capture not ready by its deadline is `Unready`, naming
//! the size: a card saves the page as it stands with that as a warning (see `Unready::best_effort`), and the other
//! captures fail, saving nothing.

use std::{fmt, time::Duration};

/// The page's snapshot marker, as one reading has it; every field empty while the page can't say yet.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(super) struct Mark {
    /// `ready`, `failed` or empty.
    pub state: String,
    /// The failure's message, when `failed`.
    pub error: String,
    /// The viewport the page was ready at, `WIDTHxHEIGHT` CSS px, when `ready`.
    pub viewport: String,
    /// What the page still waits for, when it says (`data-projections-snapshot-waiting`): a renderer painted at a size
    /// its frame no longer has.
    pub waiting: String,
}

/// What a reading of the page says about capturing it now.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Readiness {
    /// Painted at the viewport the capture set: capture it.
    Ready,
    /// Still painting, or painted for another viewport: read it again.
    Waiting,
    /// The page failed, with this message: nothing is saved.
    Failed(String),
}

/// The message of a page that failed without saying why.
const UNEXPLAINED_FAILURE: &str = "The snapshot page failed";

/// The viewport a mark names for a page `width` by `height` CSS px (see `Mark::viewport`).
pub(super) fn viewport(width: u32, height: u32) -> String {
    format!("{width}x{height}")
}

/// The capture readiness rule (see the module): `mark` read from a page the capture sized `width` by `height` CSS px.
pub(super) fn readiness(mark: &Mark, width: u32, height: u32) -> Readiness {
    match mark.state.as_str() {
        "failed" if mark.error.is_empty() => Readiness::Failed(UNEXPLAINED_FAILURE.to_owned()),
        "failed" => Readiness::Failed(mark.error.clone()),
        "ready" if mark.viewport == viewport(width, height) => Readiness::Ready,
        _ => Readiness::Waiting,
    }
}

/// A capture whose page wasn't ready by its deadline: why, naming the size it waited for. As an error it saves nothing;
/// a card saves the page as it stands instead, warning that it does (`best_effort`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Unready(String);

impl Unready {
    /// The warning on an image of the page as it stood when the time ran out.
    pub(super) fn best_effort(&self) -> String {
        format!(
            "{}, so the image shows only what it had drawn by then; a longer --timeout may let it finish",
            self.0
        )
    }

    /// The warning on an image a wider capture, out of time, left as it was.
    pub(super) fn kept(&self) -> String {
        format!("{}, so the image is the narrower one captured before", self.0)
    }
}

impl fmt::Display for Unready {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}, so nothing was saved", self.0)
    }
}

impl std::error::Error for Unready {}

/// A page that reported a failure (`Readiness::Failed`), with its message: the capture fails, saving nothing, whenever
/// it is read, even out of time.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct PageFailed(pub String);

impl fmt::Display for PageFailed {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl std::error::Error for PageFailed {}

/// `error`, from a capture whose deadline has passed (`past`, and not cancelled), as the capture out of time it is
/// (`unready`): a browser call that ran out of time after the page was ready says no more than that. A page's failure,
/// and a capture already `Unready`, stay as they are, as does any error before the deadline.
pub(super) fn out_of_time(error: anyhow::Error, past: bool, unready: impl FnOnce() -> Unready) -> anyhow::Error {
    if !past || error.downcast_ref::<PageFailed>().is_some() || error.downcast_ref::<Unready>().is_some() {
        return error;
    }
    unready().into()
}

/// Why a capture of a page `width` by `height` CSS px wasn't ready within `timeout`, from the page's last `mark`.
pub(super) fn unready(mark: &Mark, width: u32, height: u32, timeout: Duration) -> Unready {
    let seconds = timeout.as_secs();
    if mark.state == "ready" {
        return Unready(format!(
            "The renderer did not finish painting within {seconds} s (--timeout): it had painted for a {} px page, \
             not this {} px one",
            mark.viewport,
            viewport(width, height)
        ));
    }
    if !mark.waiting.is_empty() {
        return Unready(format!(
            "The renderer did not finish painting within {seconds} s (--timeout) at {} px: {}",
            viewport(width, height),
            mark.waiting
        ));
    }
    Unready(format!(
        "The renderer did not finish painting within {seconds} s (--timeout) at {} px",
        viewport(width, height)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mark(state: &str, viewport: &str) -> Mark {
        Mark {
            state: state.to_owned(),
            viewport: viewport.to_owned(),
            ..Mark::default()
        }
    }

    /// Only a mark for the viewport the capture set is ready: one painted for the page before it grew is waited past.
    #[test]
    fn a_page_is_ready_only_at_the_viewport_the_capture_set() {
        assert_eq!(readiness(&mark("ready", "1280x4096"), 1280, 4096), Readiness::Ready);
        assert_eq!(readiness(&mark("ready", "1280x800"), 1280, 4096), Readiness::Waiting);
        assert_eq!(readiness(&mark("ready", ""), 1280, 4096), Readiness::Waiting);
        assert_eq!(readiness(&mark("", ""), 1280, 4096), Readiness::Waiting);
    }

    /// A failure fails the capture at any viewport, with the page's message or one that says it failed.
    #[test]
    fn a_page_that_failed_fails_the_capture() {
        let failed = Mark {
            error: "The Graph renderer stopped".to_owned(),
            ..mark("failed", "")
        };
        assert_eq!(
            readiness(&failed, 1280, 4096),
            Readiness::Failed("The Graph renderer stopped".to_owned())
        );
        assert_eq!(
            readiness(&mark("failed", ""), 1280, 4096),
            Readiness::Failed(UNEXPLAINED_FAILURE.to_owned())
        );
    }

    /// Out of time, the capture names the size it waited for, and the size the page was painted for instead.
    #[test]
    fn a_capture_out_of_time_names_the_size_it_waited_for() {
        let timeout = Duration::from_secs(60);
        assert_eq!(
            unready(&mark("ready", "1280x800"), 1280, 4096, timeout).to_string(),
            "The renderer did not finish painting within 60 s (--timeout): it had painted for a 1280x800 px page, not \
             this 1280x4096 px one, so nothing was saved"
        );
        assert_eq!(
            unready(&mark("", ""), 1280, 4096, timeout).to_string(),
            "The renderer did not finish painting within 60 s (--timeout) at 1280x4096 px, so nothing was saved"
        );
        let resized = Mark {
            waiting: "its renderer last painted its frame at 1276x767 px, and the frame is 1276x4063 px".to_owned(),
            ..mark("", "")
        };
        assert_eq!(
            unready(&resized, 1280, 4096, timeout).to_string(),
            "The renderer did not finish painting within 60 s (--timeout) at 1280x4096 px: its renderer last painted its \
             frame at 1276x767 px, and the frame is 1276x4063 px, so nothing was saved"
        );
    }

    /// Past its deadline, a capture's browser timeout is the capture out of time; a page's failure stays a failure, and
    /// an error before the deadline stays as it was.
    #[test]
    fn only_a_capture_past_its_deadline_is_out_of_time() {
        let late = || unready(&mark("", ""), 1280, 4096, Duration::from_secs(60));
        let timed_out = || anyhow::anyhow!("The browser did not answer Page.captureScreenshot in time");
        assert!(out_of_time(timed_out(), true, late).downcast_ref::<Unready>().is_some());
        assert!(out_of_time(timed_out(), false, late).downcast_ref::<Unready>().is_none());
        let failed = out_of_time(PageFailed("The Graph renderer stopped".to_owned()).into(), true, late);
        assert_eq!(failed.to_string(), "The Graph renderer stopped");
    }

    /// An image saved out of time says what it shows, and what may let it finish.
    #[test]
    fn an_image_saved_out_of_time_says_it_shows_what_was_drawn() {
        let late = unready(&mark("", ""), 1280, 4096, Duration::from_secs(600));
        assert_eq!(
            late.best_effort(),
            "The renderer did not finish painting within 600 s (--timeout) at 1280x4096 px, so the image shows only what \
             it had drawn by then; a longer --timeout may let it finish"
        );
        assert_eq!(
            late.kept(),
            "The renderer did not finish painting within 600 s (--timeout) at 1280x4096 px, so the image is the narrower \
             one captured before"
        );
    }
}
