---
section: viewer
---

- **Report renderer catalog load failures and retry** (#328). Previously, the Inspector and VS Code treated a failed catalog load as empty for the rest of the session, making projections say their renderer was unavailable and snapshots blame the build of Projections. They now show "The renderers couldn't load (…)" with the error and retry on the next view mount. Host core adds `rendererCatalog` to share in-flight requests, cache success, clear failures so later loads retry, and return `{renderers}` or `{failure, retry}`. `withCatalogFailure` turns missing-renderer notices into the load failure, and `InspectorAssets.renderers` accepts this result or a list.
