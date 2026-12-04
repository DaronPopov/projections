---
section: behaviour-changes
---

- **`typescript-public-api` writes more types by name** (#333). Signatures referencing types from other packages, exported union aliases or long unexported types now print the name rather than the expanded type. Comparing against an extraction saved by an earlier version shows a one-time diff on those signatures; compare extractions from the same version, or re-extract both revisions.
