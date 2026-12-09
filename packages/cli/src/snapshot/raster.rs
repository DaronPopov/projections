//! The raster bound: the largest page a snapshot lays out. Every renderer draws in a frame Chrome isolates in its own
//! process, which rasterizes at the browser's density (`--scale`, `--force-device-scale-factor`) whatever density the
//! page is drawn at: `Emulation.setDeviceMetricsOverride`, which draws a page wider than the image smaller
//! (`Capture::zoom`), reaches the page's own frame only. So a renderer's frame costs its CSS size at the browser's
//! density to rasterize, however small the image draws it. A page 15,420 CSS px square drawn into a 4000 px image had
//! its renderer rasterize about 240 million pixels, sixty times the image's: each opening of the page took about 15 s,
//! and Chrome rasterized only about half of such a frame within its tile memory, drawing the stage's background where
//! the rest was. The page is laid out at most `MAX_PIXELS` device pixels on a side at the browser's
//! density, as large as any image may be, and content larger than that is fitted to it by its renderer
//! (`width::fitted`), drawing it smaller in its own frame, which costs no more to rasterize.

use super::MAX_PIXELS;

/// The largest frame edge the renderer protocol sizes, in CSS px: `rendererLimits.maxHeight`.
const RENDERER_EDGE: u32 = 20_000;

/// The largest page edge a snapshot lays out at `scale`, in CSS px: `MAX_PIXELS` device pixels at the browser's
/// density, and at most `RENDERER_EDGE` (see the module).
pub(super) fn largest_page(scale: f64) -> u32 {
    ((MAX_PIXELS / scale).floor() as u32).min(RENDERER_EDGE)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A renderer's frame never rasterizes more than the largest image's pixels on a side, at any `--scale`.
    #[test]
    fn the_largest_page_rasterizes_no_more_than_the_largest_image() {
        for scale in [0.5, 1.0, 1.5, 2.0, 4.0] {
            assert!(f64::from(largest_page(scale)) * scale <= MAX_PIXELS, "--scale {scale}");
        }
    }
}
