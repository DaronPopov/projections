# OpenRewrite data tables

This extractor builds a graph from CSV data tables exported by
[OpenRewrite](https://docs.openrewrite.org/) or Moderne, mapping which external
packages (or types) each Java source file uses in its build module and which
artifacts each build project resolves. Across a pull request, such as a
recipe-driven framework migration, it shows the change structurally: which
packages each file stopped and started using, and which artifacts were removed
or added.

Projections reads the CSV files directly from the revision with its own parser:
no third-party code, JVM, build, downloads, or calls to Moderne. Your
OpenRewrite plugin run or Moderne export produces the tables.

<!-- generated: facts -->

- ID: `openrewrite-data-tables`
- Extraction schema: [`graph/v0`](../../reference/schemas/graph.md)
- Drawn by default with: [`architecture`](../renderers/graph.md)
- Needs `--trust`: No (`none`)
- Suggested when the repository has:
  `**/org.openrewrite.java.table.TypeUses.csv`,
  `**/org.openrewrite.java.table.MethodCalls.csv`,
  `**/org.openrewrite.maven.table.DependenciesInUse.csv`

<!-- end generated: facts -->

## When to use it

Use this extractor when reviewing Java changes where types matter: framework and
library migrations (JUnit 4 to 5, `javax` to `jakarta`, switching logging APIs),
API deprecations, and dependency upgrades.

Because OpenRewrite builds its tables from type-attributed source, a statically
imported call like `assertTrue(…)` resolves to the type that declares it. Even
when the call site looks identical in a text diff, the projection distinguishes
`org.junit.Assert` from `org.junit.jupiter.api.Assertions`.

## Produce the tables

Export data tables from three OpenRewrite search recipes:

<!-- prettier-ignore -->
| Recipe | Data table |
|---|---|
| `org.openrewrite.java.search.FindTypes` | `org.openrewrite.java.table.TypeUses` |
| `org.openrewrite.java.search.FindMethods` | `org.openrewrite.java.table.MethodCalls` |
| `org.openrewrite.maven.search.DependencyInsight` or `org.openrewrite.gradle.search.DependencyInsight` | `org.openrewrite.maven.table.DependenciesInUse` |

Group the packages you care about into a declarative recipe, such as
`rewrite.yml` at the project root:

```yaml
---
type: specs.openrewrite.org/v1beta/recipe
name: com.example.ApiUsage
displayName: API usage for Projections
recipeList:
  - org.openrewrite.java.search.FindTypes:
      fullyQualifiedTypeName: org.junit..*
  - org.openrewrite.java.search.FindMethods:
      methodPattern: org.junit..* *(..)
  - org.openrewrite.maven.search.DependencyInsight:
      groupIdPattern: "*junit*"
      artifactIdPattern: "*"
```

Run the recipe with data-table export enabled, using whichever plugin version
your build already configures:

- **Maven:**

  ```sh
  mvn org.openrewrite.maven:rewrite-maven-plugin:<version>:dryRun \
    -Drewrite.activeRecipes=com.example.ApiUsage -Drewrite.exportDatatables=true
  ```

  Tables are written to `target/rewrite/datatables/<timestamp>/`.

- **Gradle:** add `exportDatatables = true` to your `rewrite { }` block and run
  `rewriteDryRun`. Tables are written to
  `<build directory>/reports/rewrite/datatables/<timestamp>/`.
- **Moderne:** export each table as CSV and name each file after its table (see
  below).

`target/` and `build/` are usually ignored, and Projections reads only the files
Git doesn't ignore unless a definition declares them as build output. That
leaves two ways to give it the tables.

### Generate them in CI

Run the recipe in your CI job before the Projections step, and declare the
tables as [build output](../../runner/execution.md#build-outputs):

```json
{
  "id": "test-api-usage",
  "title": "Test API usage",
  "extractor": "openrewrite-data-tables",
  "inputs": {"packages": ["org.junit", "org.mockito"]},
  "renderer": "architecture",
  "execution": {"buildOutputs": ["target/rewrite/datatables/**/*.csv"]}
}
```

For Gradle, declare `build/reports/rewrite/datatables/**/*.csv`. Leave `tables`
unset: the extractor finds the one timestamped directory the run wrote. A job
that runs the recipe more than once leaves several, so clean the directory first
or set `tables` to the one to read.

Projections reads declared build output wherever it extracts a commit in place:
the commit a CI job checked out and built, or your working tree. Each file and
its digest go in the extraction's provenance. Anywhere else, such as an older
commit read from Git objects, the tables don't exist. There the extraction fails
as unavailable (`BUILD_OUTPUTS_UNAVAILABLE`) instead of drawing an empty graph,
and `projections compare --ci` reuses the extraction that commit's CI run made.

The [GitHub Action](../../setup/ci.md) projects the commit its job checked out,
in place, on pushes and pull requests alike, so it reads the tables your build
step wrote. With `compare: true`, a pull request run compares its merge base
with its head instead: the merge base can reuse its push run's extraction, but
the head is read from Git objects and is reported unavailable. To compare two
revisions' tables outside CI, extract each checkout after generating its tables
and compare the saved extractions:

```sh
# In a checkout of the base, after generating its tables
projections show -p test-api-usage --json > before.json
# In a checkout of the head, after generating its tables
projections show -p test-api-usage --json > after.json
projections compare --before-extraction before.json --after-extraction after.json
```

### Commit them

Copy the CSV files into a directory Git keeps, like
`.github/projections/openrewrite/`, set `tables` to it, and commit them
alongside the change. Every revision then carries its own tables, so any two
commits compare anywhere, at the cost of regenerating and committing them with
each change.

## What it reads

Each CSV file in the `tables` directories represents one table. The extractor
identifies a file from the `# @name …` comment line above its header, or falls
back to its filename: either the table's class name
(`org.openrewrite.java.table.TypeUses.csv`) or its simple name (`TypeUses.csv`).
Files for other tables are skipped and recorded in `metadata.ignoredFiles`.

Columns match either OpenRewrite's field name (which the plugins write in the
header) or its display name; extra columns are ignored.

<!-- prettier-ignore -->
| Table | Columns read (field name / display name) |
|---|---|
| `TypeUses` | `sourceFile` / `Source file`, `concreteType` / `Concrete type` |
| `MethodCalls` | `sourceFile` / `Source file`, `className` / `Class name`, `methodName` / `Method name` |
| `DependenciesInUse` | `projectName` / `Project name`, `sourceSet` / `Source set`, `groupId` / `Group`, `artifactId` / `Artifact`, `version` / `Version`, `scope` / `Scope` |

Any subset of the three tables works; `metadata.missingTables` lists the absent
ones. A missing column fails extraction with an error naming the file, the
missing column, and the columns present.

From those rows, the extractor builds these entities and relationships:

<!-- prettier-ignore -->
| Item | Kind | Notes |
|---|---|---|
| Build module | `module` | The directory before a source file's `src/`, or `.`, containing the module's sources and build project. |
| Source file | `source` or `test-source` | Uses `test-source` under `src/test/`, `src/testFixtures/`, `src/integrationTest/`, and `src/it/`. |
| Package | `package` | Every package used by a source file. |
| Type | `type` | Emitted only with `detail: "type"`; each package contains its types. |
| Build project | `project` | Named as it appears in `DependenciesInUse`. |
| Artifact | `artifact` | `groupId:artifactId`, carrying `version` (or `versions` when projects resolve different versions). |
| `uses` | relationship | From source to package, with `data.types` for referenced types and `data.members` for called methods (`Assertions.assertTrue`). With `detail: "type"`, from source to type with its called methods. |
| `depends-on` | relationship | From project to artifact, carrying `data.version` and `data.scope`. |

Unresolved types with no package are skipped and listed in
`metadata.unattributedTypes`.

## Options

<!-- generated: inputs -->
<!-- prettier-ignore -->
| Input | Meaning |
|---|---|
| `detail` | Granularity: package (default, packages used per source file) or type (types drawn inside each package). |
| `packages` | Array of package prefixes to include; default every package in the tables. |
| `projects` | Map of build project names (DependenciesInUse's projectName) to module directories when a name differs from its directory. |
| `root` | Project-relative directory where OpenRewrite ran (the tables' sourceFile paths are relative to it); default the project's own directory. |
| `tables` | Directory (or array of directories and .csv files) with exported data tables; default the one directory with files named after the tables. |

<!-- end generated: inputs -->

- **`tables`:** reads CSV files directly inside each directory without recursing
  into subdirectories. If you omit `tables`, the extractor looks for the single
  directory containing files named after the tables, and fails if more than one
  matches. When a revision doesn't have the paths named in `tables` (for
  example, because it predates them), the extraction is empty and lists them as
  missing inputs.
- **`detail`:** setting `type` draws each package as a boundary around the types
  used from it.
- **`packages`:** prefixes match on package boundaries, so `["org.junit"]` keeps
  `org.junit` and `org.junit.jupiter.api` while excluding `org.junitpioneer`.
- **`projects`:** maps project names to module directories, such as
  `{"Larkspur Core": "larkspur-core"}`. Unmapped projects are placed in the one
  module whose directory matches their name, or in the sole module if there is
  only one. If two modules share that directory name, or nothing matches, the
  project renders outside the modules and appears in
  `metadata.unplacedProjects`.
- **`root`:** tells the extractor which directory OpenRewrite ran in, since the
  tables' `sourceFile` paths are relative to it. The value is relative to the
  project and defaults to the project's own directory. When a nested project
  uses tables from a run at the repository root, set `"root": ".."` (one `..`
  per level of nesting) so the paths are read relative to the project.

## What a comparison shows

The extractor's test fixture and the graph renderer's
`openrewrite-junit5-migration` scenario show a synthetic example: an invented
project, Larkspur, migrating tests from JUnit 4 to JUnit 5 as OpenRewrite's
JUnit 5 recipes do.

Before the change, the tests use `org.junit` (`Assert`, `Before`, `Rule`,
`Test`), `org.junit.rules` (`TemporaryFolder` and its `Builder`), and
`org.junit.runners` (`Parameterized`), while the build project depends on
`junit:junit` 4.13.2. Afterward, those `uses` edges disappear and new ones point
to `org.junit.jupiter.api` (including statically imported `Assertions` calls),
`org.junit.jupiter.api.io` (`TempDir`), and `org.junit.jupiter.params`.
`junit:junit` is replaced by the JUnit Jupiter and Platform artifacts,
`mockito-core` changes version, and existing Mockito and Hamcrest usage stays
untouched.

You can see immediately that nothing still references `org.junit`, without
having to search through the text diff.

## Start from this definition

<!-- generated: definition -->

```json
{
  "extractor": "openrewrite-data-tables",
  "id": "openrewrite-data-tables",
  "renderer": "architecture",
  "title": "OpenRewrite data tables"
}
```

<!-- end generated: definition -->

To point at a specific directory and filter to particular packages:

```json
{
  "id": "test-api-usage",
  "title": "Test API usage",
  "extractor": "openrewrite-data-tables",
  "inputs": {"tables": ".github/projections/openrewrite", "packages": ["org.junit", "org.mockito"]},
  "renderer": "architecture"
}
```

## Limitations

- **Tables must match the revision.** Because Projections never runs
  OpenRewrite, stale CSV files reflect an older snapshot of the code. Generate
  them in CI before the Projections step, or regenerate and commit them with
  each change (see [Produce the tables](#produce-the-tables)).
- **Coverage depends on your recipe.** Only packages matching your recipe's type
  patterns appear in the tables, so target the packages relevant to the change
  rather than `*..*`.
- **Type attribution comes from OpenRewrite.** Running without compiled classes
  on the classpath leaves more calls unattributed; the plugins' `dryRun` and
  `run` goals compile the project first.
- **Single repository only.** Filter a multi-repository Moderne export down to
  one repository's rows before reading it here.

## Related

- [`architecture` presentation](../renderers/graph.md#architecture): renders
  modules (and packages in `type` detail) as boundaries.
- [`spring-di`](spring-di.md): another JVM extractor that runs the application
  instead of reading exported tables.
