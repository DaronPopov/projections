---
section: authoring
---

- **`projections show --checkout COMMIT` extracts a checkout without running Git** (#PR). CI knows which commit it checked out, so `show --all --checkout $GITHUB_SHA` takes the directory to be that commit and extracts it in place without any Git command: its files are those on disk that `.gitignore` and `.git/info/exclude` don't ignore (the directory needs no `.git` at all), extractors receive that listing in the new `repository.files` request field, which the Rust, Node and Python SDKs read instead of running `git ls-files`, and nothing is cached or taken from CI artifacts. The GitHub Action now projects its checkout this way, so its default path runs no Git commands; a file Git tracks despite an ignore rule is left out, and an untracked file nothing ignores counts. See [a checkout CI names](docs/runner/execution.md#a-checkout-ci-names).
