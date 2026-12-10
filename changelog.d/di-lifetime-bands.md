---
section: renderers
---

- **The dependency-injection renderer can lay services out in lifetime bands**. A new **Layout** setting (`presentation.rendererOptions.layout: lifetimes`) puts each service in a row for its lifetime (Singleton, Scoped, Transient) and a column by how deep the composition resolves it, so a captive dependency (a singleton holding a scoped service, such as a `DbContext`) is the one red arrow leaving the Singleton row, named in the legend and counted in the summary bar. In a comparison a service whose lifetime changed moves between bands and leaves a dotted outline where it was; when the move makes a dependency captive (or releases one), the service lands first and the captive arrow turns red after it, as a beat of its own, and a step the bands draw nothing for takes no playback time. The layered composition stays the default and is drawn exactly as before. See [Options](docs/builtins/renderers/dependency-injection.md#options).
