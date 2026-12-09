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
//! committed, it shows its drawing. A frame Chrome doesn't animate, off the page's viewport, draws nothing visible and
//! isn't waited for (`FIRST_FRAME_WAIT`).

use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use serde_json::json;

use super::Browser;

/// How many animation frames a frame runs after it committed again before it is taken to show its drawing: the one
/// its commit waits for its tree to be rasterized in, the one that draws it, and one to spare.
const SETTLE_FRAMES: usize = 3;

/// How long a frame may take to run its first animation frame before it is taken to draw nothing visible: Chrome runs
/// none in a frame outside the page's viewport (a gallery's nested renderers below a clipped image), so waiting for its
/// frames would spend the capture's whole deadline. A frame on screen runs one within a frame or two, and the page is
/// idle by now (it is ready), so a busy machine's longest pause is well inside this.
const FIRST_FRAME_WAIT: Duration = Duration::from_secs(2);

/// The script that makes a frame commit again and waits until it shows its drawing (see the module), then removes what
/// it added: a transparent pixel that its compositor draws as a layer of its own, moved to make the frame commit. A
/// frame that runs no animation frame within `FIRST_FRAME_WAIT` draws nothing visible, and isn't waited for.
fn script() -> String {
    format!(
        "(async () => {{ \
           const frame = () => new Promise(resolve => requestAnimationFrame(resolve)); \
           const probe = document.createElement('div'); \
           probe.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none;will-change:transform'; \
           document.documentElement.append(probe); \
           const drawn = await Promise.race([frame().then(() => true), \
             new Promise(resolve => setTimeout(() => resolve(false), {wait}))]); \
           if (drawn) {{ \
             probe.style.transform = 'translateX(1px)'; \
             for (let count = 0; count < {SETTLE_FRAMES}; count++) await frame(); \
           }} \
           probe.remove(); \
           return drawn; \
         }})()",
        wait = FIRST_FRAME_WAIT.as_millis()
    )
}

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

/// Waits until every frame of the page whose session is `session` shows what it painted (see the module): the page's
/// own, then each renderer's out-of-process frame, attached to for it and detached from after. A frame that goes away
/// meanwhile (its renderer reloaded) is passed over: what replaces it is waited for by the page's readiness.
pub(super) fn settle(browser: &mut Browser, session: &str, deadline: Instant) -> Result<()> {
    let expression = script();
    let evaluate = |browser: &mut Browser, session: &str| {
        browser.call(
            "Runtime.evaluate",
            json!({"expression": expression, "awaitPromise": true, "returnByValue": true}),
            Some(session),
            deadline,
        )
    };
    evaluate(browser, session)?;
    for target in frames(browser, session, deadline)? {
        let Ok(attached) = browser.call(
            "Target.attachToTarget",
            json!({"targetId": target, "flatten": true}),
            None,
            deadline,
        ) else {
            continue;
        };
        let Some(frame) = attached["sessionId"].as_str().map(str::to_owned) else {
            continue;
        };
        let settled = evaluate(browser, &frame);
        let _ = browser.call("Target.detachFromTarget", json!({"sessionId": frame}), None, deadline);
        if settled.is_err() && Instant::now() >= deadline {
            settled?;
        }
    }
    Ok(())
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

    /// How far below the page's top the frame off its viewport is, CSS px.
    const OFFSCREEN: u32 = 20_000;

    /// How much slower the frame's renderer runs, as on a busy machine.
    const THROTTLING: u32 = 4;

    /// A page whose sandboxed frame (out of process, as a renderer's is) paints nothing at first, then a sheet of cards
    /// as large as itself, as a renderer that lays its drawing out once it knows its size does, and only then tells the
    /// page it painted (`painted`), as a renderer acknowledges painting.
    fn page(offscreen: bool) -> String {
        let frame = "<body style='margin:0;background:#efeee9'><script>\
            const frame = () => new Promise(resolve => requestAnimationFrame(resolve));\
            frame().then(frame).then(() => {\
              let cards = '';\
              for (let y = 16; y < innerHeight - 64; y += 40) for (let x = 16; x < innerWidth - 96; x += 60)\
                cards += `<g filter='url(#soft)'><rect x='${x}' y='${y}' width='50' height='30' rx='6' fill='#fff' stroke='#1a7f37' stroke-width='2'/>\
                  <text x='${x + 4}' y='${y + 20}' font-size='10'>C${x}</text>\
                  <path d='M${x} ${y} C ${x + 30} ${y + 60}, ${x + 60} ${y - 20}, ${x + 90} ${y + 40}' stroke='#cf222e' fill='none'/></g>`;\
              document.body.innerHTML = `<svg width='${innerWidth}' height='${innerHeight}'>\
                <defs><filter id='soft'><feGaussianBlur stdDeviation='1'/></filter></defs>${cards}</svg>`;\
              return frame().then(frame);\
            }).then(() => parent.postMessage('painted', '*'));\
            </script></body>";
        // A frame far below the viewport, as a gallery's nested renderers below a clipped image are: Chrome animates none.
        let below = if offscreen {
            format!(
                "<iframe sandbox='allow-scripts' style='position:absolute;left:0;top:{OFFSCREEN}px;width:400px;height:300px;border:0' \
                 srcdoc='<body>Below</body>'></iframe>"
            )
        } else {
            String::new()
        };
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

    /// Opens the page (`page`), waits for its frame to say it painted, throttles every frame's renderer, settles the page
    /// and captures it: the share of the capture's rows that draw a card, and how long settling took. `None` without a
    /// browser, which fails in CI.
    fn settled(offscreen: bool) -> Option<(f64, Duration)> {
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
            .call("Page.navigate", json!({"url": page(offscreen)}), Some(&session), deadline)
            .unwrap();
        let painted = || json!({"expression": "window.painted === true", "returnByValue": true});
        while browser.call("Runtime.evaluate", painted(), Some(&session), deadline).unwrap()["result"]["value"] != true {
            assert!(Instant::now() < deadline, "the frame never painted");
            thread::sleep(Duration::from_millis(20));
        }
        // The frames are renderers': out of process, where the page's own frames say nothing about their compositors.
        let targets = frames(&mut browser, &session, deadline).unwrap();
        assert_eq!(targets.len(), if offscreen { 2 } else { 1 }, "{targets:?}");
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
            browser
                .call(
                    "Emulation.setCPUThrottlingRate",
                    json!({"rate": THROTTLING}),
                    Some(&frame),
                    deadline,
                )
                .unwrap();
        }
        let started = Instant::now();
        settle(&mut browser, &session, deadline).unwrap();
        let elapsed = started.elapsed();
        let shot = browser
            .call(
                "Page.captureScreenshot",
                json!({"format": "png", "fromSurface": true}),
                Some(&session),
                deadline,
            )
            .unwrap();
        let png = browser::base64_decode(shot["data"].as_str().unwrap()).unwrap();
        let _ = pool.give(browser, page_session);
        Some((drawn_rows(&png), elapsed))
    }

    /// Once settled, a capture shows what a large out-of-process frame painted, though its renderer runs slowly: taken
    /// as the frame acknowledged painting, it showed the empty frame that Chrome kept showing while it rasterized.
    #[test]
    fn a_settled_capture_shows_what_a_large_frame_painted() {
        let Some((share, _)) = settled(false) else {
            return;
        };
        assert!(share > MOST, "only {:.0}% of the capture's rows draw a card", share * 100.0);
    }

    /// A frame off the page's viewport, which Chrome doesn't animate, isn't waited for: settling the page takes about
    /// `FIRST_FRAME_WAIT`, not the capture's deadline, and still shows what the frame on it painted.
    #[test]
    fn settling_passes_over_a_frame_off_the_viewport() {
        let Some((share, elapsed)) = settled(true) else {
            return;
        };
        assert!(share > MOST, "only {:.0}% of the capture's rows draw a card", share * 100.0);
        assert!(elapsed < 3 * FIRST_FRAME_WAIT, "settled in {elapsed:?}");
    }
}
