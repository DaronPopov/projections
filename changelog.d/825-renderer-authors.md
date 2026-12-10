---
section: renderer-authors
---

- **`nested-accents` now checks that change hues never stack** (#825). It fails a change or accent colour drawn directly on a background of another hue (the nearest painted background beneath it), rather than any hue inside a hued element. An edge isn't a background, so a modified item's amber edge around a neutral body is allowed; green or red on an amber fill still fails. The kit's `--pk-band-fill` and `--pk-band-edge` now carry a modified item's light amber band, for a renderer's own modified rows.
