//! A card frame that hugs the renderer's content: the page sizes the card to it (`hug=1`) and the capture is cropped
//! to the card, at most the viewport. Content taller than the viewport grows it first, up to the tallest snapshot, when
//! the request lets it (`grow`), and the page is opened again at that height (`open`); otherwise the image cuts the
//! content off, and says so. `--frames` keeps every frame the viewport's size. Past the tallest snapshot, it names what
//! opens on less of the content: `--entity ID`, and `--focus changes` only where that opens on something else (see
//! `focusable`). A page drawn smaller to fit the image's width (`Capture::zoom`, see `width`) grows to what the image's
//! height allows at that size.

use std::time::Instant;

use anyhow::Result;
use serde_json::{Value, json};

use super::{Browser, Capture, MAX_PIXELS, evaluate_string, navigate, wait_ready};

/// The tallest viewport a card grows to, in CSS pixels: what `--height` allows, and at most `MAX_PIXELS` device pixels.
pub(super) fn tallest(scale: f64) -> u32 {
    ((MAX_PIXELS / scale).floor() as u32).min(4096)
}

/// The tallest page a card grows to, in CSS pixels: `tallest`, more when the page is drawn smaller (`Capture::zoom`),
/// so the image is at most `tallest`, and at most `rendererLimits.maxHeight`, the tallest frame a renderer asks for.
pub(super) fn tallest_page(options: &Capture) -> u32 {
    ((f64::from(tallest(options.scale)) / options.zoom).floor() as u32).min(20_000)
}

/// Sizes the page to `options`: its width and height, drawn at the image's density times its zoom.
pub(super) fn resize(browser: &mut Browser, session: &str, options: &Capture, deadline: Instant) -> Result<()> {
    browser.call(
        "Emulation.setDeviceMetricsOverride",
        json!({
            "width": options.width, "height": options.height,
            "deviceScaleFactor": options.scale * options.zoom, "mobile": false,
            "screenWidth": options.width, "screenHeight": options.height,
        }),
        Some(session),
        deadline,
    )?;
    Ok(())
}

/// Waits for the page to lay itself out at its new size, in its next frames, and to be ready again.
pub(super) fn settle(browser: &mut Browser, session: &str, options: &Capture, deadline: Instant) -> Result<()> {
    browser.call(
        "Runtime.evaluate",
        json!({
            "expression": "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))",
            "awaitPromise": true,
            "returnByValue": true,
        }),
        Some(session),
        deadline,
    )?;
    wait_ready(browser, session, options, deadline)
}

/// How many CSS pixels more the renderer asks for than the page gives its stage: the page marks the height a hugging
/// card's stage asks for (`data-requested-height`), and a viewport too short for it shrinks the stage below that.
fn shortfall(browser: &mut Browser, session: &str, deadline: Instant) -> Result<f64> {
    let text = evaluate_string(
        browser,
        session,
        "(() => { const stage = document.querySelector('#snapshot [data-requested-height]'); \
         return stage ? String(Number(stage.dataset.requestedHeight) - stage.getBoundingClientRect().height) : '' })()",
        deadline,
    )?;
    Ok(text.parse::<f64>().ok().filter(|short| short.is_finite()).unwrap_or(0.0))
}

/// An image that cuts the renderer's content off or draws it smaller.
pub(super) struct Cropped {
    /// CSS px of height the content asked for.
    pub needed: u32,
    /// The viewport height the card grew to.
    pub grown: u32,
    /// The tallest snapshot at this scale, when the content asked for more than it.
    pub tallest: Option<u32>,
}

impl Cropped {
    /// What the image says: how much it cut off and, past the tallest snapshot, what opens on less of it, naming
    /// `--focus changes` only when `focus`, and nothing when the image is opened on one item already (`framed`).
    pub fn notice(&self, focus: bool, framed: bool) -> String {
        let limit = match self.tallest {
            Some(tallest) if framed => format!("the tallest snapshot, {tallest} px at this --scale"),
            Some(tallest) => format!(
                "the tallest snapshot, {tallest} px at this --scale; {} opens on less of it",
                if focus { "--focus changes or --entity ID" } else { "--entity ID" }
            ),
            None => format!("the {} px it grew to", self.grown),
        };
        format!(
            "The image cuts the renderer's content off or draws it smaller: it asked for {} px of height, more than {limit}",
            self.needed
        )
    }
}

/// How warnings name the document's projection: its title and ID, or its ID.
pub(super) fn projection(document: &Value) -> String {
    let shown = if document["format"] == "projections.comparison" {
        &document["after"]["projection"]
    } else {
        &document["projection"]
    };
    match (shown["id"].as_str(), shown["title"].as_str().filter(|title| !title.is_empty())) {
        (Some(id), Some(title)) if title != id => format!("the {title} projection ({id})"),
        (Some(id), _) => format!("the {id} projection"),
        _ => "the projection".to_owned(),
    }
}

/// Whether `--focus changes` opens a document presented in `mode` (the snapshot page's) on something else: a comparison
/// in any mode but a diff, which opens on its changes anyway when they don't all fit (the renderers' own focus).
pub(super) fn focusable(mode: &str) -> bool {
    !matches!(mode, "diff" | "extraction" | "")
}

/// Whether a snapshot asked for no focus, neither `--focus`, `--entity` nor `--fit` (which opens a comparison on its
/// changes): only then may its notice suggest one.
pub(super) fn unfocused(focus: &super::Focus) -> bool {
    focus.on.is_none() && focus.entity.is_none() && !focus.fit
}

/// What a hugging card that cuts its content off says (`Cropped::notice`), suggesting `--focus changes` only where
/// `options.focusable` and the mode the page presents is `focusable`.
pub(super) fn notice(browser: &mut Browser, session: &str, options: &Capture, cropped: &Cropped, deadline: Instant) -> Result<String> {
    let focus = options.focusable && cropped.tallest.is_some() && {
        let mode = evaluate_string(
            browser,
            session,
            "document.querySelector('#snapshot')?.dataset.mode ?? ''",
            deadline,
        )?;
        focusable(&mode)
    };
    Ok(cropped.notice(focus, options.framed))
}

/// Grows the page to the height its renderer asks for, at most `most` CSS px: a renderer can ask again once its stage
/// grows, so a few rounds.
pub(super) fn grow(browser: &mut Browser, session: &str, options: &mut Capture, most: u32, deadline: Instant) -> Result<()> {
    for _ in 0..3 {
        let short = shortfall(browser, session, deadline)?;
        if short < 1.0 || options.height >= most {
            break;
        }
        options.height = (options.height + short.ceil() as u32).min(most);
        resize(browser, session, options, deadline)?;
        settle(browser, session, options, deadline)?;
    }
    Ok(())
}

/// Gives a hugging card the height its content asks for: grows the viewport to it when `options.grow` and `growing`
/// (at most `tallest`), then says when the image still cuts the content off and no height could fit it. A card opened
/// on one item (`Capture::framed`) keeps the viewport's height, framed on the item, and says nothing of the rest.
fn fit(browser: &mut Browser, session: &str, options: &mut Capture, growing: bool, deadline: Instant) -> Result<Option<Cropped>> {
    if !options.hug {
        return Ok(None);
    }
    let most = if options.grow && growing && !options.framed {
        tallest_page(options)
    } else {
        options.height
    };
    grow(browser, session, options, most, deadline)?;
    let short = shortfall(browser, session, deadline)?;
    let needed = options.height + short.ceil() as u32;
    let tallest_page = tallest_page(options);
    // An explicit height is the most the image is, which a renderer fitted to its stage only draws smaller in.
    if short < 1.0 || options.framed || !(options.grow || needed > tallest_page) {
        return Ok(None);
    }
    // In the image's pixels, which a page drawn smaller (`Capture::zoom`) has fewer of than its own.
    let image = |page: u32| (f64::from(page) * options.zoom).round() as u32;
    Ok(Some(Cropped {
        needed: image(needed),
        grown: image(options.height),
        tallest: (needed > tallest_page).then(|| tallest(options.scale)),
    }))
}

/// How many times `open` opens the page at most: again each time it grows, as a renderer can ask for more once its
/// stage grows. The last opening keeps its height.
const OPENINGS: usize = 3;

/// Opens the page (`options.url`) and, once it has painted, gives a hugging card the height its content asks for
/// (`fit`), opening it afresh at that height whenever it grows, as a renderer keeps the view it opened on as its frame
/// resizes. Each opening is ready only once its renderers have painted at the size the page has (`wait_ready`, the
/// capture readiness rule), however long a renderer takes to lay its grown frame out. The last opening doesn't grow,
/// so the page is always captured at a height it opened at, and says when that cuts the content off.
pub(super) fn open(browser: &mut Browser, session: &str, options: &mut Capture, deadline: Instant) -> Result<Option<Cropped>> {
    for opening in 1..=OPENINGS {
        navigate(browser, session, &options.url, deadline)?;
        wait_ready(browser, session, options, deadline)?;
        let opened = options.height;
        let cropped = fit(browser, session, options, opening < OPENINGS, deadline)?;
        if options.height == opened {
            return Ok(cropped);
        }
    }
    unreachable!("the last opening doesn't grow")
}

/// Asks the page for a hugging card, when `hug`.
pub(super) fn hug(options: &mut Capture, hug: bool) {
    if hug {
        options.url += "&hug=1";
        options.hug = true;
    }
}

/// The screenshot's parameters: the whole viewport, or for a hugging card its height from the top (with the pixel of
/// room below its edge that the page keeps), at most the viewport's.
pub(super) fn capture_parameters(browser: &mut Browser, session: &str, options: &Capture, deadline: Instant) -> Result<Value> {
    let mut parameters = json!({"format": "png", "fromSurface": true, "captureBeyondViewport": false});
    if !options.hug {
        return Ok(parameters);
    }
    let bottom = evaluate_string(
        browser,
        session,
        "String(document.querySelector('#snapshot .pi-snapshot-card')?.getBoundingClientRect().bottom ?? '')",
        deadline,
    )?;
    if let Ok(bottom) = bottom.parse::<f64>() {
        let height = f64::from(options.height).min((bottom + 1.0).ceil()).max(1.0);
        parameters["clip"] = json!({"x": 0, "y": 0, "width": options.width, "height": height, "scale": 1});
    }
    Ok(parameters)
}
