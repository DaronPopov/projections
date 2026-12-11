//! A card's capture: as tall and as wide as its content asks for, or, out of time, the page as it stands, marked
//! incomplete (`Snapshot::incomplete`).

use anyhow::Result;

use super::{Browser, Capture, capture_card, late, width};

/// A card's capture: the PNG, whether two consecutive captures matched, a notice when it cuts the content's height off,
/// warnings when it draws the content too small to read or cuts it off at its width, top or bottom, and why it is not a
/// complete capture when the renderer ran out of time (`Snapshot::incomplete`).
pub(super) struct Card {
    pub(super) png: Vec<u8>,
    pub(super) settled: bool,
    pub(super) cropped: Option<String>,
    pub(super) warnings: Vec<String>,
    pub(super) incomplete: Option<String>,
}

/// Opens the snapshot page and captures it once it has painted, a hugging card first given the height its content asks
/// for (`hugging::open`), then as tall as its content when that ran into its top or bottom (`capture_card`), and
/// captured again as wide as its content when that was cut off and the request lets it (`width::fit`). Out of time, the
/// page as it stands, marked incomplete (`late::instead`).
pub(super) fn shoot(browser: &mut Browser, session: &str, options: &mut Capture) -> Result<Card> {
    let height = options.height;
    let first = match capture_card(browser, session, options) {
        Ok(first) => first,
        Err(error) => {
            let (png, reason) = late::instead(browser, session, options, error)?;
            return Ok(Card {
                png,
                settled: true,
                cropped: None,
                warnings: Vec::new(),
                incomplete: Some(reason),
            });
        }
    };
    let ((png, settled, cropped, cut), warnings) = width::fit(browser, session, options, height, first, capture_card)?;
    Ok(Card {
        png,
        settled,
        cropped,
        warnings: warnings.into_iter().chain(cut).collect(),
        incomplete: None,
    })
}
