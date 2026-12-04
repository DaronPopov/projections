---
section: behaviour-changes
---

- **`explore` and `adopt` now fail when repository definitions can't be read** (#326). Previously, unreadable definitions (a symlinked definitions directory, an unreadable file, or a repository with no commits) were treated as empty, proposing every candidate as new, including adopted ones. Both commands now fail with the error. Fix the definitions or commit once in a new repository, then rerun.
- **Downloaded CI artifacts missing their manifest now fail** (#326). With CI artifact downloads enabled, a `projections` artifact without `projections.artifact.json` was treated as missing and silently extracted locally. It now fails and names the run, unless an imported artifact already supplies the commit, in which case a note reports the failed download.
