//! `--png` on `projections show` and `compare`: renders a projection's real renderer bundle in a
//! headless browser and returns a PNG.
//!
//! The document (an extraction or comparison the CLI computed, or a saved one)
//! is read by a headless page (`headless`) from the in-process Inspector
//! service in document mode, with the Inspector's page and renderer policies
//! (CSP, sandboxed frames), and no listener. Its chrome-free
//! `?view=snapshot` page presents the document through the host's stage and marks
//! `<html data-projections-snapshot="ready">` once every pane has acknowledged
//! painting the requested progress and fonts are loaded. The capture waits for
//! that marker, then for two identical consecutive screenshots.
//!
//! By default the page frames everything in one rounded card (`Frame::Card`) on
//! no background, captured with alpha so the image drops onto any page; a matte
//! fills the corners instead for formats without alpha.

use std::{
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};

use crate::browser::{self, Browser, LaunchOptions, Page, Transport};
use crate::headless::{self, Host};
use crate::runtime::DefinitionSource;
use crate::service::InspectorOptions;

mod drawn;
mod height;
mod hugging;
mod page;
mod readiness;
mod recording;
mod settings;
mod subjects;
mod width;

pub use drawn::{Drawn, measure_with};
pub use page::{PageRequest, page};
pub use recording::{PlaybackFrame, Recording, record};

pub use settings::{Focus, FocusOn, Frame, MAX_PIXELS, Mode, Theme, matte, validate_settings};
pub use width::{NARROWEST, READABLE};

/// What to render and how.
pub struct Request {
    /// A `projections.extraction` or `projections.comparison` document.
    pub document: Value,
    /// The repository a custom renderer bundle is read from.
    pub repo: PathBuf,
    /// Whether custom renderers that differ from the default branch's may run.
    pub trust: bool,
    /// Which revision's definition explains a comparison; it supplies the custom renderer.
    pub definition: DefinitionSource,
    /// The revision whose definition supplies the custom renderer, when it is not the document's own: one side of a
    /// comparison keeps the comparison's definition revision (see `side`).
    pub definition_revision: Option<String>,
    /// A saved document's custom renderer as a built bundle directory (see [`crate::document_renderer`]), served
    /// instead of the repository's.
    pub renderer_bundle: Option<PathBuf>,
    /// The Inspector's browser assets.
    pub assets: PathBuf,
    /// The comparison mode; omitted, animated when the renderer supports it, else its default.
    pub mode: Option<Mode>,
    /// The animated transition's progress, 0 (before) to 1 (after, the default).
    pub progress: Option<f64>,
    /// Where the renderers open their view.
    pub focus: Focus,
    pub theme: Theme,
    pub frame: Frame,
    /// A card frame's corners in this colour (see `matte`) instead of transparent.
    pub matte: Option<String>,
    /// The viewport, in CSS pixels.
    pub width: u32,
    pub height: u32,
    /// Lets a card frame whose content asks for more than `width` widen to it, the image at most the widest snapshot
    /// and the content scaled down beyond that (see `width`); otherwise `width` is the image's, and a warning says when
    /// it cuts the content off.
    pub fit_width: bool,
    /// Device pixels per CSS pixel.
    pub scale: f64,
    /// Lets a card frame whose content asks for more than `height`, or runs into its top or bottom, grow to it, at most
    /// the tallest snapshot (`hugging::tallest`, `height::lengthen`); otherwise `height` is the most the image is, and a
    /// notice or warning says when it cuts the content off.
    pub grow: bool,
    pub browser: PathBuf,
    pub transport: Transport,
    pub sandbox: browser::Sandbox,
    /// The longest the page may take to become ready.
    pub timeout: Duration,
    pub cancel: Arc<AtomicBool>,
}

pub struct Snapshot {
    pub png: Vec<u8>,
    /// For example that a custom renderer was withheld.
    pub notices: Vec<String>,
    /// For example that the image draws the content too small to read, or cuts it off at its width.
    pub warnings: Vec<String>,
}

/// The default time to paint `document`: a minute, and a second more for every
/// five entities it holds (both sides of a comparison), at most ten minutes.
pub fn paint_timeout(document: &Value) -> Duration {
    let count = |extraction: &Value| extraction["entities"].as_array().map_or(0, Vec::len) as u64;
    let entities = if document["format"] == "projections.comparison" {
        count(&document["before"]["extraction"]) + count(&document["after"]["extraction"])
    } else {
        count(&document["extraction"])
    };
    Duration::from_secs((60 + entities / 5).min(600))
}

/// Rejects settings that can't apply to the document, before any work.
pub fn validate(request: &Request) -> Result<()> {
    validate_settings(request.width, request.height, request.scale, request.progress, request.timeout)?;
    if let Some(color) = &request.matte {
        matte(color)?;
        ensure!(request.frame == Frame::Card, "--matte fills the corners of --frame card");
    }
    match request.document["format"].as_str() {
        Some("projections.comparison") => {
            if request.progress.is_some() {
                ensure!(
                    matches!(request.mode, None | Some(Mode::Animated)),
                    "--progress applies to animated comparisons, not --mode {}",
                    request.mode.map(Mode::name).unwrap_or_default()
                );
            }
        }
        Some("projections.extraction") => {
            ensure!(
                request.mode.is_none() && request.progress.is_none(),
                "--mode and --progress apply to comparisons (<BASE>..<HEAD>), not one revision"
            );
            ensure!(
                request.focus.on != Some(FocusOn::Changes),
                "--focus changes applies to comparisons (<BASE>..<HEAD>), not one revision"
            );
        }
        _ => bail!("Snapshots present a projections.extraction or projections.comparison document"),
    }
    Ok(())
}

/// The revision whose definition (and custom renderer) applies to a document:
/// a full commit, or `working-tree`.
pub fn definition_revision(document: &Value, source: DefinitionSource) -> Option<String> {
    let extraction = if document["format"] == "projections.comparison" {
        match source {
            DefinitionSource::Base => &document["before"],
            DefinitionSource::Head => &document["after"],
        }
    } else {
        document
    };
    let revision = &extraction["provenance"]["revision"];
    if revision["kind"] == "working-tree" {
        return Some("working-tree".to_owned());
    }
    revision["commit"]
        .as_str()
        .filter(|commit| {
            [40, 64].contains(&commit.len()) && commit.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        })
        .map(str::to_owned)
}

/// One side of a comparison as an extraction document, with the revision whose definition (and custom renderer)
/// the comparison applied to both sides, so the side is drawn by the renderer that explained the comparison.
pub fn side(comparison: &Value, after: bool, source: DefinitionSource) -> Result<(Value, Option<String>)> {
    ensure!(
        comparison["format"] == "projections.comparison",
        "--side selects one side of a comparison: <BASE>..<HEAD>, or a saved projections.comparison"
    );
    let part = comparison[if after { "after" } else { "before" }].clone();
    ensure!(
        part.is_object(),
        "The comparison has no {} extraction",
        if after { "after" } else { "before" }
    );
    Ok((part, definition_revision(comparison, source)))
}

use crate::document_renderer::definition;

fn query(name: &str, value: &str) -> String {
    let encoded: String = value
        .bytes()
        .map(|byte| {
            if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
                (byte as char).to_string()
            } else {
                format!("%{byte:02X}")
            }
        })
        .collect();
    format!("&{name}={encoded}")
}

/// Renders the document and returns the PNG. A card frame hugs the renderer's content: the image is as tall as the
/// card, at most the viewport, which grows to the content first when the request lets it (`grow`).
pub async fn render(request: Request) -> Result<Snapshot> {
    render_with(request, &browser::Pool::single_use()).await
}

/// Renders as [`render`] does, in a browser from `browsers`, which keeps it for the next render.
pub async fn render_with(request: Request, browsers: &browser::Pool) -> Result<Snapshot> {
    let hug = request.frame == Frame::Card;
    let mut prepared = prepare(request).await?;
    let host = prepared.host;
    let mut notices = std::mem::take(&mut prepared.notices);
    let mut options = prepared.capture;
    hugging::hug(&mut options, hug);
    let browsers = browsers.clone();
    let captured = tokio::task::spawn_blocking(move || {
        let (mut browser, page) = open(&options, &browsers)?;
        let shot = shoot_card(&mut browser, &page.session, &mut options);
        browsers.give(browser, page)?;
        shot
    })
    .await;
    host.close().await;
    let (png, settled, cropped, narrowed) = captured.context("Snapshot capture task failed")??;
    notices.extend(cropped);
    if !settled {
        notices.push(UNSETTLED.to_owned());
    }
    Ok(Snapshot {
        png,
        notices,
        warnings: narrowed,
    })
}

const UNSETTLED: &str = "The renderer kept changing after it acknowledged painting; the snapshot shows its last frame";

struct Prepared {
    capture: Capture,
    /// Whether the document's custom renderer was withheld, so the page draws with the built-in one for its schema.
    withheld: bool,
    /// The service the capture's page reads, closed once it is captured.
    host: Arc<Host>,
    notices: Vec<String>,
}

/// Checks the request and serves its document: the snapshot page's URL (without a progress for `record`) and the host.
async fn prepare(request: Request) -> Result<Prepared> {
    validate(&request)?;
    let mut notices = Vec::new();
    let mut withheld = false;
    let mut parameters = format!(
        "?view=snapshot{}{}",
        query("theme", request.theme.name()),
        query("frame", request.frame.name())
    );
    if let Some(matte) = &request.matte {
        parameters += &query("matte", matte);
    }
    if let Some(mode) = request.mode {
        parameters += &query("mode", mode.name());
    }
    if let Some(progress) = request.progress {
        parameters += &query("progress", &progress.to_string());
    }
    if let Some(on) = request.focus.on {
        parameters += on.parameters();
    }
    if let Some(entity) = &request.focus.entity {
        ensure!(!entity.is_empty(), "--entity names an item by its ID");
        parameters += &query("entity", entity);
    }
    if request.focus.fit {
        parameters += "&fit=1";
    }
    parameters += &subjects::parameters(&request.repo, &request.document).await?;
    let bundle = definition(&request.document)["renderer"]["bundle"].as_str().map(str::to_owned);
    // A bundle directory serves the document's own renderer, whatever revision the page names.
    if bundle.is_some() && request.renderer_bundle.is_some() {
        parameters += &query("definition", "working-tree");
    } else if let Some(bundle) = &bundle {
        let revision = request
            .definition_revision
            .clone()
            .or_else(|| definition_revision(&request.document, request.definition))
            .context("The document does not name the revision of its custom renderer")?;
        let (repo, trust, recorded) = (request.repo.clone(), request.trust, definition(&request.document).clone());
        // Found before the page waits for a renderer frame that would never load.
        let found = tokio::task::spawn_blocking(move || crate::document_renderer::from_repository(&repo, trust, &recorded, &revision))
            .await?
            .with_context(|| format!("Cannot draw with the custom renderer {bundle}"))?;
        parameters += &query("definition", &found.revision);
        if let Some(reason) = found.withheld {
            withheld = true;
            parameters += "&withheld=1";
            notices.push(format!("{reason}; the snapshot uses the built-in renderer for its schema instead"));
        }
    }
    let host = Arc::new(
        Host::new(InspectorOptions {
            repo: request.repo.clone(),
            trust: request.trust,
            document: Some(request.document.clone()),
            custom_renderers: bundle.is_some() && request.renderer_bundle.is_none(),
            renderer_bundle: request.renderer_bundle.clone(),
            assets: request.assets.clone(),
            fixtures: None,
            executable: None,
            explore: None,
            candidates: Vec::new(),
            execution: Default::default(),
        })
        .await?,
    );
    let options = Capture {
        url: format!("{}/{parameters}", headless::ORIGIN),
        host: Some(host.clone()),
        handle: tokio::runtime::Handle::current(),
        browser: request.browser,
        transport: request.transport,
        sandbox: request.sandbox,
        theme: request.theme,
        transparent: request.frame == Frame::Card && request.matte.is_none(),
        width: request.width,
        height: request.height,
        scale: request.scale,
        zoom: 1.0,
        projection: hugging::projection(&request.document),
        hug: false,
        grow: request.grow,
        fit_width: request.fit_width,
        focusable: hugging::unfocused(&request.focus),
        framed: request.focus.entity.is_some(),
        snapshot: true,
        timeout: request.timeout,
        cancel: request.cancel,
    };
    Ok(Prepared {
        capture: options,
        withheld,
        host,
        notices,
    })
}

struct Capture {
    url: String,
    /// The in-process host that answers the page's requests; none for a page a server serves (the viewer's).
    host: Option<Arc<Host>>,
    handle: tokio::runtime::Handle,
    browser: PathBuf,
    transport: Transport,
    sandbox: browser::Sandbox,
    theme: Theme,
    /// Captures with alpha: the page has no background, so a card frame's corners stay transparent.
    transparent: bool,
    width: u32,
    height: u32,
    scale: f64,
    /// The share of its size the page is drawn at, so a page wider than the image may be fits it (see `width`): its
    /// device pixels per CSS pixel are `scale` times this.
    zoom: f64,
    /// The projection, as warnings name it.
    projection: String,
    /// Crops the capture to the card frame's height (the page's `hug`); `--frames` keeps every frame the viewport's size.
    hug: bool,
    /// Grows a hugging card's page to the height its content asks for (see `hugging::open`).
    grow: bool,
    /// Widens a hugging card's page to the width its content asks for (see `width::fit`).
    fit_width: bool,
    /// Whether a card the tallest snapshot cuts off may suggest `--focus changes` (see `hugging::unfocused`).
    focusable: bool,
    /// Whether the request opens the image on one item (`--entity`): its renderer frames that item and what it connects
    /// to at a readable size and cuts the rest off on purpose, so the image is neither widened (`width::widen`) nor
    /// grown (`hugging::fit`) to the whole content, says nothing of what it cuts off, and nothing suggests `--entity`
    /// again (`hugging::Cropped::notice`).
    framed: bool,
    /// Whether the page marks its snapshot readiness (`data-projections-snapshot`, see `readiness`), which a capture
    /// that sees it lapse waits for again; the viewer's own page marks its readiness another way (see `page`).
    snapshot: bool,
    timeout: Duration,
    cancel: Arc<AtomicBool>,
}

/// Waits `duration`, or bails when cancelled.
fn pause(cancel: &AtomicBool, duration: Duration) -> Result<()> {
    let end = Instant::now() + duration;
    while Instant::now() < end {
        ensure!(!cancel.load(Ordering::SeqCst), "Cancelled");
        thread::sleep(Duration::from_millis(20).min(end - Instant::now()));
    }
    Ok(())
}

/// The page's snapshot marker (`readiness::Mark`): `ready` (with the viewport it was ready at), `failed` (with its
/// message) or empty (with what it waits for, when it says), which it also is while the page can't say yet (see `page::probe`).
fn page_state(browser: &mut Browser, session: &str, deadline: Instant) -> Result<readiness::Mark> {
    let text = page::probe(
        browser,
        session,
        "(({projectionsSnapshot, projectionsSnapshotError, projectionsSnapshotViewport, projectionsSnapshotWaiting}) => \
         JSON.stringify([projectionsSnapshot ?? '', projectionsSnapshotError ?? '', projectionsSnapshotViewport ?? '', \
         projectionsSnapshotWaiting ?? '']))(document.documentElement.dataset)",
        deadline,
    )?;
    let value: Value = text
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or(json!(["", "", "", ""]));
    let field = |index: usize| value[index].as_str().unwrap_or_default().to_owned();
    Ok(readiness::Mark {
        state: field(0),
        error: field(1),
        viewport: field(2),
        waiting: field(3),
    })
}

/// Takes a browser from `browsers` and opens a page set up for capture: its size, density, theme and the served host.
fn open(options: &Capture, browsers: &browser::Pool) -> Result<(Browser, Page)> {
    let mut browser = browsers.take(LaunchOptions {
        executable: &options.browser,
        transport: options.transport,
        sandbox: options.sandbox,
        width: options.width,
        height: options.height,
        scale: options.scale,
        startup: options.timeout,
        cancel: options.cancel.clone(),
    })?;
    // From here: waiting for a launch slot doesn't spend the page's budget.
    let deadline = Instant::now() + options.timeout;
    let page = browser.open_page(deadline)?;
    let session = page.session.as_str();
    browser.call(
        "Emulation.setDeviceMetricsOverride",
        json!({
            "width": options.width, "height": options.height,
            "deviceScaleFactor": options.scale, "mobile": false,
            "screenWidth": options.width, "screenHeight": options.height,
        }),
        Some(session),
        deadline,
    )?;
    // Best effort: older browsers may lack some of these; the page applies the theme itself.
    for (method, params) in [
        (
            "Emulation.setEmulatedMedia",
            json!({"media": "screen", "features": [
                {"name": "prefers-color-scheme", "value": options.theme.name()},
                {"name": "prefers-reduced-motion", "value": "reduce"},
            ]}),
        ),
        ("Emulation.setTimezoneOverride", json!({"timezoneId": "UTC"})),
        ("Emulation.setLocaleOverride", json!({"locale": "en-US"})),
        ("Emulation.setScrollbarsHidden", json!({"hidden": true})),
    ] {
        let _ = browser.call(method, params, Some(session), deadline);
    }
    if options.transparent {
        browser
            .call(
                "Emulation.setDefaultBackgroundColorOverride",
                json!({"color": {"r": 0, "g": 0, "b": 0, "a": 0}}),
                Some(session),
                deadline,
            )
            .context("The browser cannot capture a transparent background; pass --matte COLOR")?;
    }
    if let Some(host) = &options.host {
        host.attach(&mut browser, session, options.handle.clone(), deadline)?;
    }
    Ok((browser, page))
}

fn navigate(browser: &mut Browser, session: &str, url: &str, deadline: Instant) -> Result<()> {
    let navigated = browser.call("Page.navigate", json!({"url": url}), Some(session), deadline)?;
    if let Some(error) = navigated["errorText"].as_str() {
        bail!("The browser could not open the snapshot page: {error}");
    }
    Ok(())
}

/// Opens `url` and captures it once it has painted; returns the PNG and whether two consecutive captures matched.
fn shoot(browser: &mut Browser, session: &str, url: &str, options: &Capture) -> Result<(Vec<u8>, bool)> {
    let deadline = Instant::now() + options.timeout;
    navigate(browser, session, url, deadline)?;
    wait_ready(browser, session, options, deadline)?;
    stable_capture(browser, session, options, deadline)
}

/// Opens the snapshot page and captures it once it has painted, a hugging card first given the height its content asks
/// for (`hugging::open`), then as tall as its content when that ran into its top or bottom (`capture_card`), and
/// captured again as wide as its content when that was cut off and the request lets it (`width::fit`): the PNG, whether
/// two consecutive captures matched, a notice when the image cuts the content's height off, and warnings when it draws
/// the content too small to read or cuts it off at its width, top or bottom.
#[allow(clippy::type_complexity)]
fn shoot_card(browser: &mut Browser, session: &str, options: &mut Capture) -> Result<(Vec<u8>, bool, Option<String>, Vec<String>)> {
    let height = options.height;
    let first = capture_card(browser, session, options)?;
    let ((png, settled, cropped, cut), warning) = width::fit(browser, session, options, height, first, capture_card)?;
    Ok((png, settled, cropped, warning.into_iter().chain(cut).collect()))
}

/// Captures a hugging card (`capture_hugging`), again as tall as its content when that ran into its top or bottom
/// (`height::capture`).
#[allow(clippy::type_complexity)]
fn capture_card(browser: &mut Browser, session: &str, options: &mut Capture) -> Result<(Vec<u8>, bool, Option<String>, Option<String>)> {
    height::capture(browser, session, options, capture_hugging)
}

/// Opens the snapshot page and captures it once it has painted, a hugging card first given the height its content asks
/// for, where its renderer draws it (`hugging::open`): the PNG, whether two consecutive captures matched, and a notice
/// when the image cuts the content's height off, suggesting `--focus changes` only where it opens on something else
/// (`hugging::focusable`).
fn capture_hugging(browser: &mut Browser, session: &str, options: &mut Capture) -> Result<(Vec<u8>, bool, Option<String>)> {
    let deadline = Instant::now() + options.timeout;
    let cropped = hugging::open(browser, session, options, deadline)?;
    let (png, settled) = stable_capture(browser, session, options, deadline)?;
    let notice = cropped
        .map(|cropped| hugging::notice(browser, session, options, &cropped, deadline))
        .transpose()?;
    Ok((png, settled, notice))
}

/// A string-valued expression evaluated in the page.
fn evaluate_string(browser: &mut Browser, session: &str, expression: &str, deadline: Instant) -> Result<String> {
    let result = browser.call(
        "Runtime.evaluate",
        json!({"expression": expression, "returnByValue": true}),
        Some(session),
        deadline,
    )?;
    Ok(result["result"]["value"].as_str().unwrap_or_default().to_owned())
}

/// Waits until the page reports it painted at the viewport `options` sets (the capture readiness rule,
/// `readiness::readiness`), failing when it reports a failure or the deadline passes, which saves nothing.
fn wait_ready(browser: &mut Browser, session: &str, options: &Capture, deadline: Instant) -> Result<()> {
    let mut last = readiness::Mark::default();
    loop {
        ensure!(
            Instant::now() < deadline,
            "{}",
            readiness::unready(&last, options.width, options.height, options.timeout)
        );
        last = match page_state(browser, session, deadline) {
            Ok(mark) => mark,
            // Out of time while reading the page: why it wasn't ready says more than the browser's timeout.
            Err(_) if Instant::now() >= deadline => {
                bail!("{}", readiness::unready(&last, options.width, options.height, options.timeout))
            }
            Err(error) => return Err(error),
        };
        match readiness::readiness(&last, options.width, options.height) {
            readiness::Readiness::Ready => return Ok(()),
            readiness::Readiness::Failed(message) => bail!("{message}"),
            readiness::Readiness::Waiting => pause(&options.cancel, READING_INTERVAL)?,
        }
    }
}

/// How long `wait_ready` waits between readings of the page's marker.
const READING_INTERVAL: Duration = Duration::from_millis(100);

/// How many captures `stable_capture` takes at most, since the page was last ready, to find two consecutive ones alike.
const STABLE_ATTEMPTS: usize = 10;

/// Same input, same image: waits for fonts and two frames, then takes
/// captures until two consecutive ones match, each taken while the page is still ready (`readiness`): a snapshot page
/// that stops being ready (a renderer asked for a new height, or its frame resized) is waited for again, and its
/// captures from before don't count. Returns the PNG and whether they matched.
fn stable_capture(browser: &mut Browser, session: &str, options: &Capture, deadline: Instant) -> Result<(Vec<u8>, bool)> {
    let cancel = &options.cancel;
    let mut previous: Option<Vec<u8>> = None;
    let mut attempts = 0;
    while attempts < STABLE_ATTEMPTS {
        attempts += 1;
        browser.call(
            "Runtime.evaluate",
            json!({
                "expression": "document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))",
                "awaitPromise": true,
                "returnByValue": true,
            }),
            Some(session),
            deadline,
        )?;
        let parameters = hugging::capture_parameters(browser, session, options, deadline)?;
        let shot = browser.call("Page.captureScreenshot", parameters, Some(session), deadline)?;
        let png = browser::base64_decode(shot["data"].as_str().context("No screenshot data")?)?;
        ensure!(png.starts_with(b"\x89PNG\r\n\x1a\n"), "The browser returned no PNG");
        match readiness::readiness(&page_state(browser, session, deadline)?, options.width, options.height) {
            readiness::Readiness::Failed(message) => bail!("{message}"),
            readiness::Readiness::Waiting if options.snapshot => {
                // Captures from before it lapsed don't count, nor do the attempts they took; `deadline` still bounds it.
                wait_ready(browser, session, options, deadline)?;
                previous = None;
                attempts = 0;
                continue;
            }
            _ => {}
        }
        if previous.as_ref() == Some(&png) {
            return Ok((png, true));
        }
        previous = Some(png);
        pause(cancel, Duration::from_millis(150))?;
    }
    Ok((previous.context("No screenshot")?, false))
}
