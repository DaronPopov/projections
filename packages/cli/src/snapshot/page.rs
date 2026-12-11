//! `projections view screenshot --page`: the viewer's own page, its header, toolbar and summary bar around the
//! projection, captured in a headless browser from the running viewer. The page opens as a capture (`?capture`), so
//! the viewer neither counts it as the person's nor takes its reports; it marks `data-projections-viewer="ready"`
//! once it shows the view settled. It shows the view as a fresh page does: the viewer's projection, pair, mode and
//! selection, not the person's playback position or zoom.

use std::{
    path::PathBuf,
    sync::{Arc, atomic::AtomicBool},
    time::{Duration, Instant},
};

use anyhow::{Context, Result, bail, ensure};
use serde_json::json;

use super::{Capture, Snapshot, Theme, UNSETTLED, navigate, open, pause, stable_capture, validate_settings};

/// The viewer page to capture, and how.
pub struct PageRequest {
    /// The viewer page's URL, with its token (and `?viewer=` for a named viewer).
    pub url: String,
    pub theme: Theme,
    pub width: u32,
    pub height: u32,
    pub browser: PathBuf,
    pub timeout: Duration,
}

/// Captures the viewer's page once it shows the view settled.
pub async fn page(request: PageRequest) -> Result<Snapshot> {
    validate_settings(request.width, request.height, 1.0, None, request.timeout)?;
    let separator = if request.url.contains('?') { '&' } else { '?' };
    let options = Capture {
        url: format!("{}{separator}capture", request.url),
        host: None,
        handle: tokio::runtime::Handle::current(),
        browser: request.browser,
        transport: Default::default(),
        sandbox: crate::browser::Sandbox::from_environment(),
        theme: request.theme,
        transparent: false,
        width: request.width,
        height: request.height,
        scale: 1.0,
        zoom: 1.0,
        projection: String::new(),
        hug: false,
        grow: false,
        fit_width: false,
        focusable: false,
        snapshot: false,
        timeout: request.timeout,
        cancel: Arc::new(AtomicBool::new(false)),
    };
    let (png, settled) = tokio::task::spawn_blocking(move || {
        let browsers = crate::browser::Pool::single_use();
        let (mut browser, page) = open(&options, &browsers)?;
        let session = page.session.clone();
        let deadline = Instant::now() + options.timeout;
        let shot = navigate(&mut browser, &session, &options.url, deadline)
            .and_then(|()| wait_ready(&mut browser, &session, &options, deadline))
            .and_then(|()| stable_capture(&mut browser, &session, &options, deadline));
        browsers.give(browser, page)?;
        shot
    })
    .await
    .context("Page capture task failed")??;
    Ok(Snapshot {
        png,
        notices: if settled { Vec::new() } else { vec![UNSETTLED.to_owned()] },
        warnings: Vec::new(),
        incomplete: None,
    })
}

/// Waits until the page says it shows the view settled (`data-projections-viewer`, see the Inspector's `viewerMark`):
/// extracted, and painted by its renderer, which says when it can't.
fn wait_ready(browser: &mut crate::browser::Browser, session: &str, options: &Capture, deadline: Instant) -> Result<()> {
    settle(
        || {
            probe(
                browser,
                session,
                "(({projectionsViewer, projectionsViewerRenderer, projectionsViewerError}) => JSON.stringify([projectionsViewer ?? '', \
                 projectionsViewerRenderer ?? '', projectionsViewerError ?? '']))(document.documentElement.dataset)",
                deadline,
            )
        },
        || pause(&options.cancel, Duration::from_millis(100)),
        deadline,
        options.timeout,
    )
}

/// Reads the page's state with `probe` until it is `ready`, waiting with `wait` between readings: fails when it says it
/// `failed`, or when it isn't ready by `deadline`, naming what it was still doing (`unready`). A reading that says
/// nothing, or nothing readable (the page between documents, see `probe`), is read again.
fn settle(
    mut probe: impl FnMut() -> Result<Option<String>>,
    mut wait: impl FnMut() -> Result<()>,
    deadline: Instant,
    timeout: Duration,
) -> Result<()> {
    // The page's last `[mark, renderer, error]`, which a capture that runs out of time names.
    let mut last: [String; 3] = Default::default();
    loop {
        ensure!(Instant::now() < deadline, "{}", unready(&last[0], &last[1], timeout));
        let said = match probe() {
            Ok(said) => said,
            Err(_) if Instant::now() >= deadline => bail!("{}", unready(&last[0], &last[1], timeout)),
            Err(error) => return Err(error),
        };
        if let Some(state) = said.and_then(|text| serde_json::from_str::<[String; 3]>(&text).ok()) {
            last = state;
            match last[0].as_str() {
                "ready" => return Ok(()),
                "failed" => bail!("{}; nothing was saved", last[2]),
                _ => {}
            }
        }
        wait()?;
    }
}

/// One reading of a page's state while waiting for it: the string `expression` gives, or none while the page can't
/// say yet. Read right after `Page.navigate`, the old document can be swapping out for the new one: it has no
/// `documentElement` (the expression throws), or its execution context is gone (the browser answers the evaluation
/// with an error). Only the connection to the browser failing fails it.
pub(super) fn probe(browser: &mut crate::browser::Browser, session: &str, expression: &str, deadline: Instant) -> Result<Option<String>> {
    reading(browser.call(
        "Runtime.evaluate",
        json!({"expression": expression, "returnByValue": true}),
        Some(session),
        deadline,
    ))
}

/// What the browser's answer to a `probe`'s evaluation says (see `probe`).
fn reading(answer: Result<serde_json::Value>) -> Result<Option<String>> {
    match answer {
        Ok(result) => Ok(result["result"]["value"].as_str().map(str::to_owned)),
        Err(error) if unanswered(&error) => Ok(None),
        Err(error) => Err(error),
    }
}

/// Whether the browser answered an evaluation with an error, as it does while the page navigates (its execution context
/// destroyed, or not found yet), rather than failing to answer.
fn unanswered(error: &anyhow::Error) -> bool {
    error.to_string().starts_with("Runtime.evaluate failed:")
}

/// Why the viewer's page wasn't captured: still `mark` (`busy` or `painting`, by `renderer`) after `timeout`.
fn unready(mark: &str, renderer: &str, timeout: Duration) -> String {
    let seconds = timeout.as_secs();
    if mark == "painting" {
        format!("The {renderer} renderer didn't finish drawing the viewer's page within {seconds} s, so nothing was saved")
    } else {
        format!("The viewer's page didn't settle within {seconds} s: it is still extracting, or can't reach the viewer")
    }
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, Instant};

    /// A renderer slow to say it has painted is named when the capture gives up on it, which saves nothing.
    #[test]
    fn a_page_still_painting_names_its_renderer() {
        let timeout = Duration::from_secs(120);
        assert_eq!(
            super::unready("painting", "Graph", timeout),
            "The Graph renderer didn't finish drawing the viewer's page within 120 s, so nothing was saved"
        );
        assert!(super::unready("busy", "", timeout).contains("still extracting"));
    }

    /// Readings of a page that says, in turn, each of `said`, then the last again; and how many it took.
    fn settle(said: &[Option<&str>], timeout: Duration) -> (anyhow::Result<()>, usize) {
        let mut readings = 0;
        let result = super::settle(
            || {
                readings += 1;
                Ok(said[(readings - 1).min(said.len() - 1)].map(str::to_owned))
            },
            || Ok(()),
            Instant::now() + timeout,
            timeout,
        );
        (result, readings)
    }

    /// Read right after navigating, the page can be between documents: no answer, an empty one (no `documentElement`
    /// to read) or an unreadable one is read again, until the page says it is ready.
    #[test]
    fn a_page_between_documents_is_read_again_until_it_is_ready() {
        let ready = r#"["ready","Graph",""]"#;
        let (result, readings) = settle(
            &[None, Some(""), Some("null"), Some(r#"["busy","",""]"#), Some(ready)],
            Duration::from_secs(5),
        );
        assert!(result.is_ok(), "{result:?}");
        assert_eq!(readings, 5);
    }

    /// The browser answering an evaluation with an error, as it does while the page navigates, is a reading that says
    /// nothing, read again; losing the browser, or being cancelled, still fails the capture.
    #[test]
    fn an_evaluation_the_browser_answers_with_an_error_is_read_again() {
        let navigating = || Err(anyhow::anyhow!("Runtime.evaluate failed: Execution context was destroyed."));
        assert!(super::reading(navigating()).unwrap().is_none());
        // No value: the expression threw, with no document element to read.
        assert!(
            super::reading(Ok(serde_json::json!({"result": {"type": "undefined"}})))
                .unwrap()
                .is_none()
        );
        for fatal in [
            "The browser closed its DevTools connection",
            "Cancelled",
            "The browser did not answer Runtime.evaluate in time",
        ] {
            assert_eq!(super::reading(Err(anyhow::anyhow!(fatal))).unwrap_err().to_string(), fatal);
        }
        let ready = serde_json::json!({"result": {"type": "string", "value": r#"["ready","Graph",""]"#}});
        let mut answers = vec![Ok(ready), navigating()].into_iter().rev().collect::<Vec<_>>();
        let result = super::settle(
            || super::reading(answers.pop().unwrap()),
            || Ok(()),
            Instant::now() + Duration::from_secs(5),
            Duration::from_secs(5),
        );
        assert!(result.is_ok(), "{result:?}");
        let mut answers = vec![Err(anyhow::anyhow!("Cancelled"))];
        let result = super::settle(
            || super::reading(answers.pop().unwrap()),
            || Ok(()),
            Instant::now() + Duration::from_secs(5),
            Duration::from_secs(5),
        );
        assert_eq!(result.unwrap_err().to_string(), "Cancelled");
    }

    /// Only the page saying it failed, or not being ready in time, fails the capture; out of time, it names the renderer
    /// it was waiting for, even when the page said nothing readable since.
    #[test]
    fn a_page_fails_only_when_it_says_so_or_runs_out_of_time() {
        let (result, _) = settle(
            &[Some(""), Some(r#"["failed","Graph","The extractor failed"]"#)],
            Duration::from_secs(5),
        );
        assert_eq!(result.unwrap_err().to_string(), "The extractor failed; nothing was saved");
        let (result, _) = settle(&[Some(r#"["painting","Graph",""]"#), Some("")], Duration::from_millis(50));
        assert!(
            result
                .unwrap_err()
                .to_string()
                .starts_with("The Graph renderer didn't finish drawing")
        );
    }
}
