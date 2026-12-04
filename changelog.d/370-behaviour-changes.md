---
section: behaviour-changes
---

- **The GitHub Action projects the commit its job checked out, on pull requests too; comparing is opt-in** (#370). By default every run, push or pull request, extracts only the checked-out commit (`GITHUB_SHA`, a pull request's merge commit) in place, with what earlier steps built, uploads those extractions and summarizes them: a pull request no longer compares its merge base with its head, reuses the merge base's artifact, posts a comment or renders before and after snapshots. Set the new `compare: true` input to keep that comparison (it still needs `fetch-depth: 0`); `comment: true` now posts only alongside it, and logs a warning otherwise. A pull request run's artifact manifest names the projected commit as `subject.revision`. See [what a pull request projects](docs/setup/ci.md#what-a-pull-request-projects).
