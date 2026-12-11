---
section: renderer-authors
---

- **`changes-shown` holds a bare mark to the rule once its status is drawn** (#834). A modified item whose own element has no text (a circle whose name and status are drawn in a label layer above it) used to be skipped. Mark status words drawn apart from their item with the SDK's new `statusOf(ids)` (`data-projections-status-of`): the item then counts as drawn, and the check fails it unless it shows what changed (`changedValueOf(ids)` marks a part drawn apart that does).
- **`nested-accents` lets a category's name sit on its own categorical fill inside a change ring** (#834). SVG text marked `data-projections-category` is that category's mark, not an accent, while it lies on its own entity's element of the same category; mark text drawn in another layer with the SDK's new `categoryOf(id, key)` (`data-projections-category-of`) to name its entity. Anywhere else, categorical SVG text now counts like any text, where before its color was exempt everywhere, and its outline counts as before. Such text also keeps a color of its own in the endpoint checks' palette, apart from its category's fill.
