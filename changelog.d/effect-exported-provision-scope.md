---
section: fixes
---

- **Exported Effect programs show Layers scoped to each run.** A module-level `Effect.provide` stored in an exported Effect no longer appears as a startup singleton.
