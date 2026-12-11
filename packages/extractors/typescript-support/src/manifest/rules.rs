//! The names and tables the manifest rules read, from `rules.json` beside this module: the one statement of them, which
//! the Node helper reads too (`src/typescript/rules.ts`). `rules.schema.json` documents each field.

use serde::Deserialize;
use std::sync::LazyLock;

const RULES: &str = include_str!("rules.json");

static PARSED: LazyLock<Rules> = LazyLock::new(|| serde_json::from_str(RULES).expect("rules.json matches its schema"));

/// The manifest rules' names and tables.
pub fn rules() -> &'static Rules {
    &PARSED
}

/// What `rules.json` holds.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rules {
    pub conditions: Conditions,
    pub extensions: Extensions,
    pub patterns: Patterns,
    pub types_versions: TypesVersionsRules,
    /// Directories that conventionally hold build output, which a revision doesn't include unless it is committed.
    pub build_directories: Vec<String>,
    pub alternatives: Alternatives,
}

/// `package.json` `exports` conditions.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Conditions {
    /// Conditions that choose a module format or its types rather than an environment: they never label an entry.
    pub format: Vec<String>,
    /// The prefix of a `types` condition for a range of compiler versions (`types@>=5.0`), a format condition too.
    pub versioned_types_prefix: String,
    /// Conditions TypeScript always matches: one that always resolves ends its search.
    pub always: Vec<String>,
    /// The condition TypeScript takes first among the format conditions when it always resolves.
    pub preferred: String,
}

/// File extensions.
#[derive(Debug, Deserialize)]
pub struct Extensions {
    /// Extensions of an export target that is code; a target without an extension is code too.
    pub code: Vec<String>,
    /// Declaration file extensions: a pattern of sources (`*.ts`) doesn't expose them.
    pub declaration: Vec<String>,
    /// Extensions a source may have, in the order an extensionless target tries them.
    pub source: Vec<String>,
}

/// Pattern exports (`./*` to `./src/*.ts`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Patterns {
    /// Directories of tests and tooling, whose files a pattern export doesn't expose as API.
    pub tooling: Vec<String>,
    /// Infixes that mark a file a test, whatever directory it is in.
    pub test_infixes: Vec<String>,
    /// Each declaration extension and the extension of the module it declares (`.d.ts` declares `.js`), longest first.
    pub declares: Vec<(String, String)>,
}

/// `package.json` `typesVersions`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TypesVersionsRules {
    /// The file the root subpath stands for when the manifest names no `types` or `typings`.
    pub default_types: String,
}

/// The files an export target may name, in the order the extractor tries them.
#[derive(Debug, Deserialize)]
pub struct Alternatives {
    /// After the target itself, one file per rewrite: the target with its suffix replaced by the first of the rewrite's
    /// `(suffix, replacement)` pairs that matches, or the target itself when none does.
    pub rewrites: Vec<Vec<(String, String)>>,
    /// For a target without an extension: each extension appended to the target, then to `<target>/<index>`.
    pub extensionless: Vec<String>,
    /// The module name a directory target stands for.
    pub index: String,
}

/// Whether `names` holds `name`.
pub(super) fn holds(names: &[String], name: &str) -> bool {
    names.iter().any(|item| item == name)
}

/// Whether `path` ends with one of `suffixes`.
pub(super) fn ends_with_any(path: &str, suffixes: &[String]) -> bool {
    suffixes.iter().any(|suffix| path.ends_with(suffix.as_str()))
}
