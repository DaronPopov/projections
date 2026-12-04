---
section: fixes
---

- **Extractors keep `\` in Linux and macOS file names** (#309). `scip-file-references`, `swift-package-dependencies`, `workspace-dependencies`, `swift-public-api` and `rust-public-api` previously replaced every `\` in a path with `/`, turning a root or file named `a\b` into `a/b` on Linux and macOS. They now follow the extractor SDK rule that treats `\` as a path separator only on Windows. The SDK adds `repository_path`, which checks that a path stays within the repository and returns it `/`-separated, and `slashed`, which converts native path separators to `/`.
