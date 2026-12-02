---
section: built-ins
---

- **`openrewrite-data-tables` is a new built-in extractor for Java** (#264). It reads the `TypeUses`, `MethodCalls` and `DependenciesInUse` CSV tables exported by the project's own OpenRewrite or Moderne run, mapping each Java source file's external packages (or types) within its build module and each build project's artifacts for `architecture` to draw. It runs no JVM, downloads nothing and pulls in no third-party code; see [its guide](docs/builtins/extractors/openrewrite-data-tables.md) to export the tables.
