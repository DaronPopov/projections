---
description: "OpenRewrite data tables: Java package usage and build dependencies (graph/v0)"
---

# OpenRewrite data tables — `graph/v0`

Reads the `TypeUses`, `MethodCalls` and `DependenciesInUse` tables that an
OpenRewrite or Moderne run exported as CSV. From them it maps the external
packages (or types) each Java source file uses, inside its build module, and the
artifacts each build project depends on.

Everything comes from the revision's files, read with a small CSV reader
(`src/csv.rs`). The only dependency is the extractor SDK, so there's no JVM,
build, download, third-party code or call to Moderne. See
[the user guide](../../../docs/builtins/extractors/openrewrite-data-tables.md)
for how to produce the tables and configure the projection.

## Inputs

<!-- prettier-ignore -->
| Key | Meaning |
|---|---|
| `tables` | Directory, or array of directories and `.csv` files, containing the exported tables. Default: the one directory with files named after the tables. |
| `detail` | `package` (default) or `type`. |
| `packages` | Package prefixes to include. Default: all. |
| `projects` | Map of build project names to module directories. |

## Layout

<!-- prettier-ignore -->
| File | Contents |
|---|---|
| `src/csv.rs` | RFC 4180 CSV reader that also parses OpenRewrite's `# @name` comment lines above the header |
| `src/tables.rs` | Supported table schemas, field and display column names, and file identification |
| `src/graph.rs` | Graph construction for modules, sources, packages, types, projects, and artifacts |
| `tests/migration.rs` | Golden tests for a JUnit 4 to 5 migration plus error cases for missing tables and columns |

Update the golden files with
`PROJECTIONS_UPDATE_GOLDEN=1 cargo test -p projections-extractor-openrewrite-data-tables`.
