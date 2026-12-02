# JUnit 4 to JUnit 5 migration tables

This fixture contains synthetic OpenRewrite data tables for an invented
weather-station service called Larkspur (package `com.example.larkspur`, module
`larkspur-core`) migrating its tests from JUnit 4 to JUnit 5. All paths,
packages, classes, and build project names are fabricated rather than copied
from any real repository; only public library Maven coordinates and types
(`junit:junit`, `org.junit.jupiter`, `org.mockito`, `org.hamcrest`) are real.

`before/rewrite/` and `after/rewrite/` store the three CSV tables in the format
exported by rewrite-maven-plugin's `dryRun -Drewrite.exportDatatables=true`,
with `# @name` comment lines above a field-name header: `TypeUses` and
`MethodCalls` as `FindTypes` and `FindMethods` emit them, plus
`DependenciesInUse` as `DependencyInsight` emits it.

Across the migration, `Assert` moves to `Assertions`, `@Before` to
`@BeforeEach`, a `TemporaryFolder` rule built via its nested `Builder` to
`@TempDir`, and a Parameterized runner to `@ParameterizedTest`. The fixture also
includes a Mockito upgrade alongside Hamcrest and Mockito usage that stays
unchanged.

`before.expected.json` and `after.expected.json` hold the golden extractor
output for each revision.
