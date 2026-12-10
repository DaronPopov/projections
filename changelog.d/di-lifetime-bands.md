---
section: renderers
---

- **The dependency-injection renderer can lay services out in lifetime bands**. A new **Layout** setting (`presentation.rendererOptions.layout: lifetimes`) puts each service in a row for its lifetime (Singleton, Scoped, Transient) and a column by how deep the composition resolves it, so a captive dependency (a singleton holding a scoped service, such as a `DbContext`) is the one red arrow leaving the Singleton row, named in the legend and counted in the summary bar. In a comparison a service whose lifetime changed moves between bands and leaves a dotted outline where it was. The layered composition stays the default and is drawn exactly as before. See [Options](docs/builtins/renderers/dependency-injection.md#options).
