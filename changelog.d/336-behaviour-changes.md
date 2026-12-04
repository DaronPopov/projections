---
section: behaviour-changes
---

- **`typescript-public-api` no longer extracts referenced projects' APIs** (#336). A tsconfig with its own files treats referenced projects as dependencies, and a tsconfig inside a package selects only that package. If a projection relied on a package tsconfig's references to cover several packages, switch to a solution tsconfig (`"files": []` with `references`), list their tsconfigs in `inputs.tsconfigs`, or set `inputs.entrypoints`.
