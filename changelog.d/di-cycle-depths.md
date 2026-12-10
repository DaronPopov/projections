---
section: fixes
---

- **A dependency cycle no longer lifts what it reaches to the entry point's row**. The dependency-injection renderer's layered layout stopped at a cycle, so every service the cycle reached was drawn in the top row beside the entry point; it now breaks the cycle where the composition first reaches it, as the database renderer's ranks do. A composition without a cycle lays out exactly as before.
