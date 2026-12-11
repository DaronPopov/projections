---
section: renderers
---

- **Graph and API labels are set in the format their extraction declares** (#900). Graph cards and API rows draw each label run by run, code in monospace and text in the UI font, so a task name or a scenario title reads in words and a route keeps its method in words beside its path in code. The graph renderers no longer guess which labels are prose from their words; a label no extraction declares is drawn in monospace as written. A new `scheduled-tasks` graph scenario shows text labels.
