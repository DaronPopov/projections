//! The paint rule: a capture shows what each renderer painted only once Chrome has rasterized it. A renderer
//! acknowledges painting (the page's readiness, `readiness`) once its drawing is committed to its compositor, but
//! Chrome draws a frame from the last tree it has rasterized, and goes on showing the one before (after a page opens,
//! nothing: the stage's background, or a renderer's notice drawn before its fitted drawing) until it has rasterized
//! every tile of the new one. That takes about a second for a frame the size of the largest image and longer on a busy
//! machine, so a capture taken as the renderers acknowledged showed a stage with no cards in it, and so did the next
//! one, which matched it, and the image was saved blank.
//!
//! Every renderer draws in a frame of its own process (Chrome isolates sandboxed frames), with a compositor of its own
//! that the page's frames say nothing about. So before a capture, each of the page's frames, its own included, is made
//! to commit again (`script`): a frame doesn't commit while it has a tree waiting to be rasterized, and a frame's
//! callbacks don't run until its last commit is done, so once each frame has run `SETTLE_FRAMES` of them after it
//! committed, it shows its drawing. A frame off the page's viewport, which Chrome doesn't animate, draws nothing visible
//! and isn't waited for (`on_viewport`). Whether a frame is on it is read from its `<iframe>`'s box, never from how
//! soon it runs an animation frame: a frame still rasterizing a large drawing runs none until it is done, which takes
//! seconds on a machine without a GPU, and taken for one off the viewport it was captured empty. Only a frame nested
//! in another renderer's, whose box the page can't read, is given up on when it runs none within
//! `FIRST_FRAME_WAIT`.

use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use serde_json::json;

use super::Browser;

/// How many animation frames a frame runs after it committed again before it is taken to show its drawing: the one
/// its commit waits for its tree to be rasterized in, the one that draws it, and one to spare.
const SETTLE_FRAMES: usize = 3;

/// How long a frame nested in another renderer's (whose box the page can't read, see `on_viewport`) may take to run its
/// first animation frame before it is taken to draw nothing visible: Chrome runs none in a frame outside the page's
/// viewport (a gallery's nested renderers below a clipped image), so waiting for its frames would spend the capture's
/// whole deadline.
const FIRST_FRAME_WAIT: Duration = Duration::from_secs(2);

/// The script that starts making a frame commit again and waiting until it shows its drawing (see the module), kept in
/// the frame's `SETTLING` to be awaited, then removing what it added: a transparent pixel that its compositor draws as a
/// layer of its own, moved to make the frame commit. With a `wait` (a frame whose box the page can't read), a frame that
/// runs no animation frame within it draws nothing visible, and isn't waited for; without, it is waited for, however
/// long it takes to rasterize.
fn script(wait: Option<Duration>) -> String {
    let first = wait.map_or_else(
        || "frame().then(() => true)".to_owned(),
        |wait| {
            format!(
                "Promise.race([frame().then(() => true), new Promise(resolve => setTimeout(() => resolve(false), {}))])",
                wait.as_millis()
            )
        },
    );
    format!(
        "window.{SETTLING} = (async () => {{ \
           const frame = () => new Promise(resolve => requestAnimationFrame(resolve)); \
           const probe = document.createElement('div'); \
           probe.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none;will-change:transform'; \
           document.documentElement.append(probe); \
           const drawn = await {first}; \
           if (drawn) {{ \
             probe.style.transform = 'translateX(1px)'; \
             for (let count = 0; count < {SETTLE_FRAMES}; count++) await frame(); \
           }} \
           probe.remove(); \
           return drawn; \
         }})(); true"
    )
}

/// The property of a frame's window that holds its settling (`script`), started in every frame before any is awaited.
const SETTLING: &str = "__projectionsSettling";

/// The renderers' frames on the page whose session is `session`, each a DevTools target: the out-of-process frames in
/// the page's browser context.
fn frames(browser: &mut Browser, session: &str, deadline: Instant) -> Result<Vec<String>> {
    let page = browser.call("Target.getTargetInfo", json!({}), Some(session), deadline)?;
    let context = page["targetInfo"]["browserContextId"]
        .as_str()
        .context("The browser named no context for the page")?
        .to_owned();
    let targets = browser.call("Target.getTargets", json!({}), None, deadline)?;
    Ok(targets["targetInfos"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter(|target| target["type"] == "iframe" && target["browserContextId"] == context.as_str())
        .filter_map(|target| target["targetId"].as_str().map(str::to_owned))
        .collect())
}

/// Whether the renderer's frame `target` is on the page's viewport: whether the box of its `<iframe>` in the page whose
/// session is `session` overlaps the viewport with some width and height (`shows_on`). `None` when the page can't say,
/// as for a frame nested in another renderer's, whose `<iframe>` is in that renderer's document.
fn on_viewport(browser: &mut Browser, session: &str, target: &str, deadline: Instant) -> Option<bool> {
    let owner = browser
        .call("DOM.getFrameOwner", json!({"frameId": target}), Some(session), deadline)
        .ok()?;
    let node = owner["backendNodeId"].as_i64()?;
    let model = browser
        .call("DOM.getBoxModel", json!({"backendNodeId": node}), Some(session), deadline)
        .ok()?;
    let metrics = browser.call("Page.getLayoutMetrics", json!({}), Some(session), deadline).ok()?;
    let view = &metrics["cssLayoutViewport"];
    let (width, height) = (view["clientWidth"].as_f64()?, view["clientHeight"].as_f64()?);
    // The border quad, x and y by turns, relative to the viewport.
    let quad: Vec<f64> = model["model"]["border"]
        .as_array()?
        .iter()
        .filter_map(serde_json::Value::as_f64)
        .collect();
    shows_on(&quad, width, height)
}

/// Whether a box, `quad`'s corners (x and y by turns, relative to the viewport), shows some of itself on a viewport
/// `width` by `height`: its overlap with it has width and height. A frame collapsed to no height (a stage squeezed under
/// its legend) shows nothing, and isn't waited for. `None` without corners.
fn shows_on(quad: &[f64], width: f64, height: f64) -> Option<bool> {
    let (xs, ys): (Vec<f64>, Vec<f64>) = quad.chunks(2).filter_map(|point| Some((*point.first()?, *point.get(1)?))).unzip();
    let low = |values: &[f64]| values.iter().copied().fold(f64::INFINITY, f64::min);
    let high = |values: &[f64]| values.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let overlap = |low: f64, high: f64, end: f64| high.min(end) - low.max(0.0) > 0.0;
    (!xs.is_empty()).then(|| overlap(low(&xs), high(&xs), width) && overlap(low(&ys), high(&ys), height))
}

/// Waits until every frame of the page whose session is `session` shows what it painted (see the module): the page's
/// own, then each renderer's out-of-process frame on the viewport, attached to for it and detached from after, however
/// long it takes to rasterize; and a frame nested in another renderer's for at most `FIRST_FRAME_WAIT` if it runs no
/// animation frame. A frame off the viewport isn't waited for. A frame that goes away meanwhile (its renderer reloaded)
/// is passed over: what replaces it is waited for by the page's readiness.
pub(super) fn settle(browser: &mut Browser, session: &str, deadline: Instant) -> Result<()> {
    let mut sessions = vec![(session.to_owned(), false, None)];
    for target in frames(browser, session, deadline)? {
        let wait = match on_viewport(browser, session, &target, deadline) {
            Some(false) => continue,
            Some(true) => None,
            None => Some(FIRST_FRAME_WAIT),
        };
        let attached = browser.call(
            "Target.attachToTarget",
            json!({"targetId": target, "flatten": true}),
            None,
            deadline,
        );
        if let Some(frame) = attached.ok().and_then(|attached| attached["sessionId"].as_str().map(str::to_owned)) {
            sessions.push((frame, true, wait));
        }
    }
    // Every frame starts settling before any is awaited, so nested frames Chrome doesn't animate wait out their
    // `FIRST_FRAME_WAIT` together rather than one after another.
    let call = |browser: &mut Browser, frame: &str, expression: String, wait: bool| {
        browser.call(
            "Runtime.evaluate",
            json!({"expression": expression, "awaitPromise": wait, "returnByValue": true}),
            Some(frame),
            deadline,
        )
    };
    let mut result = Ok(());
    for (frame, renderer, wait) in &sessions {
        let started = call(browser, frame, script(*wait), false);
        if !renderer {
            result = started.map(|_| ());
        }
    }
    for (frame, renderer, _) in &sessions {
        let settled = call(browser, frame, format!("window.{SETTLING}"), true);
        match (renderer, settled) {
            // A renderer's frame that went away meanwhile (its renderer reloaded) is passed over: what replaces it is
            // waited for by the page's readiness. The page's own frame must settle.
            (true, Err(error)) if Instant::now() >= deadline => result = result.and(Err(error)),
            (false, Err(error)) => result = result.and(Err(error)),
            _ => {}
        }
    }
    for (frame, renderer, _) in &sessions {
        if *renderer {
            let _ = browser.call("Target.detachFromTarget", json!({"sessionId": frame}), None, deadline);
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::browser::{self, LaunchOptions, Pool, Sandbox, Transport};
    use std::{
        sync::{Arc, atomic::AtomicBool},
        thread,
        time::Duration,
    };

    /// The page's side, CSS px at density 1: the largest image's.
    const SIDE: u32 = 4096;

    /// The frame's background, `#efeee9`.
    const BACKGROUND: [u8; 3] = [0xef, 0xee, 0xe9];

    /// How many levels a channel differs from the background for a pixel to count as drawn.
    const DRAWN: u8 = 24;

    /// The share of rows a capture that shows the sheet draws in, at least.
    const MOST: f64 = 0.5;

    /// How far below the page's top the frames off its viewport are, CSS px, and how many there are.
    const OFFSCREEN: u32 = 20_000;
    const OFFSCREEN_FRAMES: usize = 4;

    /// How much slower the frame's renderer runs, as on a busy machine.
    const THROTTLING: u32 = 4;

    /// How late the frame that draws late runs its next animation frame, ms: past `FIRST_FRAME_WAIT`.
    const LATE: u64 = 3_000;

    /// What the page's frames do (see `page`).
    #[derive(Clone, Copy, PartialEq, Eq)]
    enum Kind {
        /// One frame on the viewport, which draws a sheet of cards as large as itself before it says it painted.
        Sheet,
        /// One light frame on the viewport, and frames far below it.
        Offscreen,
        /// One frame on the viewport, which says it painted with nothing drawn, then runs its next animation frame only
        /// `LATE` ms on and draws the sheet then: as a frame still rasterizing a large drawing on a machine without a
        /// GPU shows the empty frame, and runs no animation frame, for seconds.
        Late,
    }

    /// A page whose sandboxed frame (out of process, as a renderer's is) paints nothing at first, then a sheet of cards
    /// as large as itself, as a renderer that lays its drawing out once it knows its size does, and only then tells the
    /// page it painted (`painted`), as a renderer acknowledges painting; or as `kind` says.
    fn page(kind: Kind) -> String {
        // Beside frames off the viewport, the frame on it draws a line, cheap to rasterize however slow the machine, so
        // settling it again measures what the frames off it add.
        let light = "<body><script>\
            const frame = () => new Promise(resolve => requestAnimationFrame(resolve));\
            frame().then(frame).then(() => { document.body.textContent = 'On the viewport'; return frame().then(frame) })\
            .then(() => parent.postMessage('painted', '*'));\
            </script></body>";
        let draw = "const draw = () => {\
              let cards = '';\
              for (let y = 16; y < innerHeight - 64; y += 40) for (let x = 16; x < innerWidth - 96; x += 60)\
                cards += `<g filter='url(#soft)'><rect x='${x}' y='${y}' width='50' height='30' rx='6' fill='#fff' stroke='#1a7f37' stroke-width='2'/>\
                  <text x='${x + 4}' y='${y + 20}' font-size='10'>C${x}</text>\
                  <path d='M${x} ${y} C ${x + 30} ${y + 60}, ${x + 60} ${y - 20}, ${x + 90} ${y + 40}' stroke='#cf222e' fill='none'/></g>`;\
              document.body.innerHTML = `<svg width='${innerWidth}' height='${innerHeight}'>\
                <defs><filter id='soft'><feGaussianBlur stdDeviation='1'/></filter></defs>${cards}</svg>`;\
            };";
        let sheet = format!(
            "<body style='margin:0;background:#efeee9'><script>{draw}\
            const frame = () => new Promise(resolve => requestAnimationFrame(resolve));\
            frame().then(frame).then(() => {{ draw(); return frame().then(frame) }}).then(() => parent.postMessage('painted', '*'));\
            </script></body>"
        );
        // Says it painted, then the next animation frame anything asks for runs `LATE` ms on, a frame after it draws the
        // sheet: as the frame of a drawing still being rasterized runs only once it shows.
        let late = format!(
            "<body style='margin:0;background:#efeee9'><script>{draw}\
            const real = requestAnimationFrame.bind(window);\
            const frame = () => new Promise(resolve => real(resolve));\
            frame().then(frame).then(() => {{\
              let first = true;\
              window.requestAnimationFrame = callback => {{\
                if (!first) return real(callback);\
                first = false;\
                return setTimeout(() => {{ draw(); real(() => real(callback)) }}, {LATE});\
              }};\
              parent.postMessage('painted', '*');\
            }});\
            </script></body>"
        );
        let frame = match kind {
            Kind::Sheet => sheet,
            Kind::Offscreen => light.to_owned(),
            Kind::Late => late,
        };
        let offscreen = kind == Kind::Offscreen;
        // Frames far below the viewport, as a gallery's nested renderers below a clipped image are: Chrome animates none.
        let below: String = (0..if offscreen { OFFSCREEN_FRAMES } else { 0 })
            .map(|index| {
                format!(
                    "<iframe sandbox='allow-scripts' style='position:absolute;left:{}px;top:{OFFSCREEN}px;width:400px;height:300px;border:0' \
                     srcdoc='<body>Below</body>'></iframe>",
                    index * 400
                )
            })
            .collect();
        let page = format!(
            "<body style='margin:0;background:#efeee9'><iframe sandbox='allow-scripts' \
             style='border:0;display:block;width:100vw;height:100vh' srcdoc=\"{frame}\"></iframe>{below}<script>\
             addEventListener('message', event => {{ if (event.data === 'painted') window.painted = true }})</script></body>"
        );
        format!("data:text/html;base64,{}", browser::base64_encode(page.as_bytes()))
    }

    /// The share of the capture's rows, a twentieth in from its top and bottom, that draw a card: about nine in ten
    /// once the frame shows its sheet, none while it shows the empty frame.
    fn drawn_rows(png: &[u8]) -> f64 {
        let mut decoder = png::Decoder::new(png);
        decoder.set_transformations(png::Transformations::EXPAND);
        let mut reader = decoder.read_info().unwrap();
        let mut buffer = vec![0; reader.output_buffer_size()];
        let frame = reader.next_frame(&mut buffer).unwrap();
        let (width, height, channels) = (frame.width as usize, frame.height as usize, frame.color_type.samples());
        let rows = height / 20..height - height / 20;
        let count = rows.len();
        let drawn = rows
            .filter(|y| {
                (0..width).any(|x| {
                    let at = (y * width + x) * channels;
                    buffer[at..at + 3].iter().zip(BACKGROUND).any(|(a, b)| a.abs_diff(b) > DRAWN)
                })
            })
            .count();
        drawn as f64 / count as f64
    }

    /// Opens the page (`page`), waits for its frame to say it painted, throttles its renderer (the sheet's), settles the page
    /// once and captures it: the share of the capture's rows that draw a card, and, with frames `offscreen`, how long
    /// settling it again took. `None` without a
    /// browser, which fails in CI.
    fn settled(kind: Kind) -> Option<(f64, Duration)> {
        let offscreen = kind == Kind::Offscreen;
        let executable = match browser::find(None) {
            Ok(executable) => executable,
            Err(error) => {
                assert!(std::env::var_os("CI").is_none(), "{error}");
                eprintln!("skipping: {error}");
                return None;
            }
        };
        let pool = Pool::single_use();
        let mut browser = pool
            .take(LaunchOptions {
                executable: &executable,
                transport: Transport::default(),
                width: SIDE,
                height: SIDE,
                scale: 1.0,
                sandbox: Sandbox::from_environment(),
                startup: Duration::from_secs(60),
                cancel: Arc::new(AtomicBool::new(false)),
            })
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(60);
        let page_session = browser.open_page(deadline).unwrap();
        let session = page_session.session.clone();
        browser
            .call(
                "Emulation.setDeviceMetricsOverride",
                json!({"width": SIDE, "height": SIDE, "deviceScaleFactor": 1, "mobile": false}),
                Some(&session),
                deadline,
            )
            .unwrap();
        browser
            .call("Page.navigate", json!({"url": page(kind)}), Some(&session), deadline)
            .unwrap();
        let painted = || json!({"expression": "window.painted === true", "returnByValue": true});
        while browser.call("Runtime.evaluate", painted(), Some(&session), deadline).unwrap()["result"]["value"] != true {
            assert!(Instant::now() < deadline, "the frame never painted");
            thread::sleep(Duration::from_millis(20));
        }
        // The frames are renderers': out of process, where the page's own frames say nothing about their compositors.
        let targets = frames(&mut browser, &session, deadline).unwrap();
        assert_eq!(targets.len(), 1 + if offscreen { OFFSCREEN_FRAMES } else { 0 }, "{targets:?}");
        for target in targets {
            let attached = browser
                .call(
                    "Target.attachToTarget",
                    json!({"targetId": target, "flatten": true}),
                    None,
                    deadline,
                )
                .unwrap();
            let frame = attached["sessionId"].as_str().unwrap().to_owned();
            // The sheet's renderer is a busy one; with frames off the viewport, settling is only timed, and the frame that
            // draws late is slow of itself.
            if kind != Kind::Sheet {
                continue;
            }
            browser
                .call(
                    "Emulation.setCPUThrottlingRate",
                    json!({"rate": THROTTLING}),
                    Some(&frame),
                    deadline,
                )
                .unwrap();
        }
        // One settle, as a capture takes, then the capture.
        settle(&mut browser, &session, deadline).unwrap();
        let shot = browser
            .call(
                "Page.captureScreenshot",
                json!({"format": "png", "fromSurface": true}),
                Some(&session),
                deadline,
            )
            .unwrap();
        let png = browser::base64_decode(shot["data"].as_str().unwrap()).unwrap();
        // Settled again, once the frame on the viewport shows its sheet: what settling waits for the frames off it, which
        // a slow machine's rasterizing doesn't add to.
        let started = Instant::now();
        if offscreen {
            settle(&mut browser, &session, deadline).unwrap();
        }
        let elapsed = started.elapsed();
        let _ = pool.give(browser, page_session);
        Some((drawn_rows(&png), elapsed))
    }

    /// Once settled, a capture shows what a large out-of-process frame painted, though its renderer runs slowly: taken
    /// as the frame acknowledged painting, it showed the empty frame that Chrome kept showing while it rasterized.
    #[test]
    fn a_settled_capture_shows_what_a_large_frame_painted() {
        let Some((share, _)) = settled(Kind::Sheet) else {
            return;
        };
        assert!(share > MOST, "only {:.0}% of the capture's rows draw a card", share * 100.0);
    }

    /// Frames off the page's viewport, which Chrome doesn't animate, aren't waited for, and are given up on together:
    /// settling the page takes about one `FIRST_FRAME_WAIT`, not one each nor the capture's deadline.
    #[test]
    fn settling_passes_over_a_frame_off_the_viewport() {
        let Some((_, elapsed)) = settled(Kind::Offscreen) else {
            return;
        };
        // About one `FIRST_FRAME_WAIT` (four, one after another, are 8 s), with room for a slow runner.
        assert!(elapsed < 3 * FIRST_FRAME_WAIT, "settled again in {elapsed:?}");
    }

    /// A frame on the viewport that runs no animation frame for longer than `FIRST_FRAME_WAIT`, as one still
    /// rasterizing a large drawing on a machine without a GPU does, is waited for: taken for a frame off the viewport,
    /// it was captured empty (F-f02791b179ab, a dependency-injection comparison's image blank but for its footer).
    #[test]
    fn a_frame_on_the_viewport_is_waited_for_however_late_it_draws() {
        let Some((share, _)) = settled(Kind::Late) else {
            return;
        };
        assert!(share > MOST, "only {:.0}% of the capture's rows draw a card", share * 100.0);
    }

    /// A frame shows on the viewport only where it overlaps it with width and height: one collapsed to no height, or
    /// beside or below it, doesn't.
    #[test]
    fn a_frame_shows_only_where_it_overlaps_the_viewport() {
        let rect = |left: f64, top: f64, right: f64, bottom: f64| [left, top, right, top, right, bottom, left, bottom];
        assert_eq!(shows_on(&rect(20.0, 20.0, 120.0, 220.0), 1280.0, 800.0), Some(true));
        assert_eq!(shows_on(&rect(-50.0, -50.0, 10.0, 10.0), 1280.0, 800.0), Some(true));
        assert_eq!(shows_on(&rect(20.0, 20.0, 120.0, 20.0), 1280.0, 800.0), Some(false));
        assert_eq!(shows_on(&rect(20.0, 800.0, 120.0, 900.0), 1280.0, 800.0), Some(false));
        assert_eq!(shows_on(&rect(1280.0, 20.0, 1300.0, 120.0), 1280.0, 800.0), Some(false));
        assert_eq!(shows_on(&[], 1280.0, 800.0), None);
    }
}
