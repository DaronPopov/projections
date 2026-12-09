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
//! committed, it shows its drawing.

use std::time::Instant;

use anyhow::{Context, Result};
use serde_json::json;

use super::Browser;

/// How many animation frames a frame runs after it committed again before it is taken to show its drawing: the one
/// its commit waits for its tree to be rasterized in, the one that draws it, and one to spare.
const SETTLE_FRAMES: usize = 3;

/// The script that makes a frame commit again and waits until it shows its drawing (see the module), then removes what
/// it added: a transparent pixel that its compositor draws as a layer of its own, moved to make the frame commit.
fn script() -> String {
    format!(
        "(async () => {{ \
           const frame = () => new Promise(resolve => requestAnimationFrame(resolve)); \
           const probe = document.createElement('div'); \
           probe.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none;will-change:transform'; \
           document.documentElement.append(probe); \
           await frame(); \
           probe.style.transform = 'translateX(1px)'; \
           for (let count = 0; count < {SETTLE_FRAMES}; count++) await frame(); \
           probe.remove(); \
           return true; \
         }})()"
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

    /// How much slower the frame's renderer runs, as on a busy machine.
    const THROTTLING: u32 = 4;

    /// A page whose sandboxed frame (out of process, as a renderer's is) paints nothing at first, then a sheet of cards
    /// as large as itself, as a renderer that lays its drawing out once it knows its size does, and only then tells the
    /// page it painted (`painted`), as a renderer acknowledges painting.
    fn page() -> String {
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
        let page = format!(
            "<body style='margin:0;background:#efeee9'><iframe sandbox='allow-scripts' \
             style='border:0;display:block;width:100vw;height:100vh' srcdoc=\"{frame}\"></iframe><script>\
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

    /// Once settled, a capture shows what a large out-of-process frame painted, though its renderer runs slowly: taken
    /// as the frame acknowledged painting, it showed the empty frame that Chrome kept showing while it rasterized.
    #[test]
    fn a_settled_capture_shows_what_a_large_frame_painted() {
        let executable = match browser::find(None) {
            Ok(executable) => executable,
            Err(error) => {
                assert!(std::env::var_os("CI").is_none(), "{error}");
                eprintln!("skipping: {error}");
                return;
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
            .call("Page.navigate", json!({"url": page()}), Some(&session), deadline)
            .unwrap();
        let painted = || json!({"expression": "window.painted === true", "returnByValue": true});
        while browser.call("Runtime.evaluate", painted(), Some(&session), deadline).unwrap()["result"]["value"] != true {
            assert!(Instant::now() < deadline, "the frame never painted");
            thread::sleep(Duration::from_millis(20));
        }
        // The frame is a renderer's: out of process, where the page's own frames say nothing about its compositor.
        let targets = frames(&mut browser, &session, deadline).unwrap();
        assert_eq!(targets.len(), 1, "{targets:?}");
        let attached = browser
            .call(
                "Target.attachToTarget",
                json!({"targetId": targets[0], "flatten": true}),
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
        let _ = pool.give(browser, page_session);
        let share = drawn_rows(&png);
        assert!(share > MOST, "only {:.0}% of the capture's rows draw a card", share * 100.0);
    }
}
