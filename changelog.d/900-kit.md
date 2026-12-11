---
section: kit
---

- **Labels as declared runs** (#900). `labelRuns(item, extraction)` in the SDK's presentation helpers resolves an item's label into runs of code and text, from its `labelParts`, else its `labelFormat`, else its kind's vocabulary default, else `code`; `wholeLabelFormat`, `normalizedRuns` and `runsFormat` go with it, and `kindLabelFormat` in `@githubnext/projections-schemas` reads the vocabulary defaults. The kit's `LabelText` draws runs in HTML, `GraphCanvas` draws card labels from them by default (pass `labelRuns` to change them), and `rowLabelRuns`, `labelRunsWidth` and `cutRuns` keep, measure and cut runs for comparison rows and SVG cards. See [labels in their declared format](docs/guides/renderer-kit-type.md#labels-in-their-declared-format).
