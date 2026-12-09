---
section: fixes
---

- **`--png` images of large renderings show their content instead of a blank stage** (#PR). A capture taken as the renderers acknowledged painting showed what Chrome had drawn before it finished rasterizing their frames: for a large dependency-injection container or graph, an empty stage, or only its top. Each frame is now made to show what it painted before a capture or measure. The page `--png` lays out is also at most 8192 device pixels on a side (4096 CSS px at `--scale 2`), as large as the image may be: a renderer's frame rasterized at full size whatever the image drew it at, so a page 15,000 px wide cost sixty times the image's pixels. Content wider than that is fitted to it by its renderer, so the narrowness warning for very wide content now names about 49% rather than 20%.
