---
section: kit
---

- **`regionRuns` marks changed list rows as kit change runs**. Pass each row's change in list order to get its class and `data-change`, `data-run-start` and `data-run-end` attributes, joining neighbouring changed rows into a single region with one edge instead of drawing one per row. `changeRuns` and `runAttributes` return only the run boundaries. The harness now checks every built-in renderer's diff for doubled change edges between neighbouring rows and change tints that stop short of their card's sides. See [One line per boundary](docs/guides/renderer-kit-components.md#one-line-per-boundary).
