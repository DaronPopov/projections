---
section: renderer-authors
---

- **`changes-shown` holds a bare mark to the rule once its status is drawn** (#834). A modified item whose own element has no text (a circle whose name and status are drawn in a label layer above it) used to be skipped. Mark status words drawn apart from their item with the SDK's new `statusOf(ids)` (`data-projections-status-of`): the item then counts as drawn, and the check fails it unless it shows what changed (`changedValueOf(ids)` marks a part drawn apart that does).
