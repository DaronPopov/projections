//! OpenRewrite data tables a project's own OpenRewrite or Moderne run produced
//! (`TypeUses`, `MethodCalls` and `DependenciesInUse`, exported as CSV), read
//! from the revision's files: which external packages (or types) each source
//! file uses, grouped in its build module, and each build project's resolved
//! dependencies. It runs nothing: no JVM, no build, no download. The tables
//! carry OpenRewrite's type attribution, so a call through a static import is
//! attributed to the type that declares it.

mod csv;
mod graph;
mod runs;
mod tables;

use anyhow::{Result, bail, ensure};
use graph::{Detail, Options};
pub(crate) use projections_extractor_sdk::basename;
use projections_extractor_sdk::{Context, Descriptor, Trust, extraction, object, strings, text};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use tables::Table;

pub const ID: &str = "openrewrite-data-tables";

const SCHEMA: &str = "graph/v0";

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: "OpenRewrite data tables",
        description: "External packages used by each Java source file and each build project's dependencies, read from exported OpenRewrite or Moderne data tables",
        schema: SCHEMA,
        renderer: "architecture",
        trust: Trust::None,
        access: projections_extractor_sdk::Access::Files,
        determinism: projections_extractor_sdk::Determinism::Pure,
        inputs: json!({
            "tables": "Directory (or array of directories and .csv files) with exported data tables; default the one directory with files named after the tables, or the newest of several timestamped runs in the same directory; directories elsewhere fail",
            "detail": "Granularity: package (default, packages used per source file) or type (types drawn inside each package)",
            "packages": "Array of package prefixes to include; default every package in the tables",
            "projects": "Map of build project names (DependenciesInUse's projectName) to module directories when a name differs from its directory",
            "root": "Project-relative directory the tables' sourceFile paths are relative to; default the repository's root, which OpenRewrite's plugins and Moderne write them relative to"
        }),
        template_inputs: None,
        template_execution: None,
        detects: &[
            "**/org.openrewrite.java.table.TypeUses.csv",
            "**/org.openrewrite.java.table.MethodCalls.csv",
            "**/org.openrewrite.maven.table.DependenciesInUse.csv",
        ],
    }
}

pub fn requires_trust(_inputs: &Value) -> bool {
    false
}

/// The files whose changes may change what it shows, given `inputs`: its default relevance hints, globs relative to the
/// project ([`projections_extractor_sdk::relevance`]). Soft: they never limit what it reads.
pub fn relevance(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::*;

    let tables = named(inputs, &["tables"]);
    if tables.is_empty() {
        under(".", descriptor().detects)
    } else {
        tables
    }
}

/// The repository files that configure what it reads without being what it describes, given `inputs`: the declarative
/// recipe file the OpenRewrite run loads (`rewrite.yml`, which the Maven and Gradle plugins read from the directory it
/// ran in, `inputs.root`). Narrowing a recipe's type pattern there changes the tables, and so the extraction, without a
/// change to the code. Project-relative, like `relevance`.
pub fn configuration(inputs: &Value) -> Vec<String> {
    const RECIPE: &str = "rewrite.yml";
    match inputs.get("root").and_then(Value::as_str).map(|root| root.trim_end_matches('/')) {
        // The directory is literal: its glob characters (`[`, `*`) are escaped as one-character classes.
        Some(root) if !root.is_empty() && root != "." => vec![format!("{}/{RECIPE}", glob_literal(root))],
        _ => vec![RECIPE.to_owned()],
    }
}

/// `literal`, a path, as a glob that matches exactly it: each glob character as a one-character class (`[*]`).
fn glob_literal(literal: &str) -> String {
    literal
        .chars()
        .map(|character| {
            if "*?[{}".contains(character) {
                format!("[{character}]")
            } else {
                character.to_string()
            }
        })
        .collect()
}

fn table_file(path: &str) -> bool {
    path.ends_with(".csv")
}

/// The CSV files to read: those `inputs.tables` names (directories' CSV files,
/// not their subdirectories'), or those named after a table this extractor
/// reads in the one directory that holds them. `None` when none of the declared
/// paths exists at this revision.
fn table_paths(cx: &Context, inputs: &Value, options: &Options) -> Result<Option<Vec<String>>> {
    let files = cx.files()?;
    let Some(declared) = inputs.get("tables") else {
        // A table's file is named after its class or its simple name, as `tables::identify` accepts.
        let named: BTreeSet<&str> = Table::ALL.iter().flat_map(|table| [table.name(), table.simple_name()]).collect();
        let mut found: Vec<&String> = files
            .iter()
            .filter(|file| basename(file).strip_suffix(".csv").is_some_and(|name| named.contains(name)))
            .collect();
        let directories: BTreeSet<&str> = found.iter().copied().map(|file| runs::parent(file)).collect();
        if directories.len() > 1 {
            // Each recipe run adds a timestamped directory, and they pile up
            // until the build directory is cleaned: the newest is the latest run's.
            let Some(newest) = runs::newest_run(&directories) else {
                bail!(
                    "OpenRewrite data tables are in more than one directory ({}), and they aren't timestamped runs in the same directory: set inputs.tables to the one to read",
                    directories
                        .iter()
                        .map(|dir| if dir.is_empty() { "." } else { dir })
                        .collect::<Vec<_>>()
                        .join(", ")
                );
            };
            runs::one_run_per_build(cx, &found, newest, options)?;
            found.retain(|file| runs::parent(file) == newest);
        }
        if found.is_empty() {
            bail!(
                "No OpenRewrite data tables were found. Declare where your build writes them in execution.buildOutputs (such as target/rewrite/datatables/**/*.csv), or commit the CSV files your OpenRewrite run exported ({}) and set inputs.tables to their directory",
                Table::ALL
                    .iter()
                    .map(|table| format!("{}.csv", table.name()))
                    .collect::<Vec<_>>()
                    .join(", ")
            );
        }
        return Ok(Some(found.into_iter().cloned().collect()));
    };
    let declared = match declared {
        Value::String(_) => vec![text(declared, "inputs.tables")?.to_owned()],
        _ => strings(declared, "inputs.tables")?,
    };
    ensure!(!declared.is_empty(), "inputs.tables must name at least one directory or .csv file");
    let mut paths = BTreeSet::new();
    let mut any = false;
    for path in declared {
        let path = path.trim_start_matches("./").trim_end_matches('/').to_owned();
        if !cx.subject_exists(&path)? {
            continue;
        }
        any = true;
        if table_file(&path) && !cx.is_dir(&path)? {
            paths.insert(path);
            continue;
        }
        // List the directory from the repository's files, so a directory outside a
        // nested project (`../tables`) is read too; the paths stay project-relative.
        let directory = cx.repository_path(&path)?;
        let prefix = if directory.is_empty() {
            String::new()
        } else {
            format!("{directory}/")
        };
        for file in cx.repository_files()? {
            if let Some(name) = file.strip_prefix(&prefix)
                && !name.contains('/')
                && table_file(name)
            {
                paths.insert(if path.is_empty() || path == "." {
                    name.to_owned()
                } else {
                    format!("{path}/{name}")
                });
            }
        }
    }
    Ok(any.then(|| paths.into_iter().collect()))
}

fn options(inputs: &Value) -> Result<Options> {
    let detail = match inputs.get("detail").map(|value| text(value, "inputs.detail")).transpose()? {
        None | Some("package") => Detail::Package,
        Some("type") => Detail::Type,
        Some(other) => bail!("inputs.detail must be package or type, not {other}"),
    };
    let packages = match inputs.get("packages") {
        None => Vec::new(),
        Some(value) => strings(value, "inputs.packages")?
            .into_iter()
            .map(|prefix| prefix.trim_end_matches(".*").trim_end_matches('.').to_owned())
            .collect(),
    };
    let mut projects = BTreeMap::new();
    if let Some(value) = inputs.get("projects") {
        for (name, directory) in object(value, "inputs.projects")? {
            projects.insert(name.clone(), text(directory, &format!("inputs.projects.{name}"))?.to_owned());
        }
    }
    Ok(Options {
        detail,
        packages,
        projects,
        project: String::new(),
        root: String::new(),
    })
}

/// Where the tables' `sourceFile` paths start, repository-relative (empty for
/// the repository's root): `inputs.root`, relative to the project, else the
/// repository's root. OpenRewrite's Maven and Gradle plugins write each source
/// file's path relative to the Git repository's root, wherever the build
/// started, and Moderne's exports do too, so a definition in a subdirectory
/// reads them as they are; `root` is for tables whose paths start elsewhere.
fn source_root(cx: &Context, inputs: &Value) -> Result<String> {
    let Some(root) = inputs.get("root") else {
        return Ok(String::new());
    };
    cx.repository_path(text(root, "inputs.root")?)
        .map_err(|error| anyhow::anyhow!("inputs.root must stay within the repository: {error}"))
}

pub fn collect(cx: &Context) -> Result<Value> {
    let inputs = &cx.definition()["inputs"];
    let options = Options {
        project: cx.project().to_owned(),
        root: source_root(cx, inputs)?,
        ..options(inputs)?
    };
    let Some(paths) = table_paths(cx, inputs, &options)? else {
        // None of the declared tables exists at this revision (before they were added).
        return Ok(extraction(SCHEMA, vec![], vec![], None));
    };
    let mut read = Vec::new();
    let mut ignored = Vec::new();
    for path in &paths {
        match tables::read(path, &cx.read_source(path)?)? {
            Some(table) => read.push(table),
            None => ignored.push(path.clone()),
        }
    }
    if read.is_empty() {
        bail!(
            "None of {} is an OpenRewrite data table this extractor reads. It reads {}, identified by the `# @name` line OpenRewrite writes above the header, else by the file name",
            if paths.is_empty() {
                "the declared paths' files".to_owned()
            } else {
                paths.join(", ")
            },
            Table::ALL.iter().map(|table| table.name()).collect::<Vec<_>>().join(", ")
        );
    }
    let found: BTreeSet<Table> = read.iter().map(|table| table.table).collect();
    let graph = graph::build(&read, &options);
    let mut metadata = json!({
        "tables": read.iter().map(|table| json!({"table": table.table.name(), "path": table.path})).collect::<Vec<_>>(),
        "missingTables": Table::ALL.iter().filter(|table| !found.contains(table)).map(|table| table.name()).collect::<Vec<_>>(),
        "ignoredFiles": ignored,
    });
    if !graph.unattributed.is_empty() {
        metadata["unattributedTypes"] = json!(graph.unattributed);
    }
    if !graph.unplaced.is_empty() {
        metadata["unplacedProjects"] = json!(graph.unplaced);
        metadata["limitations"] = json!([
            "Some build projects matched no module directory, so they are drawn outside the modules: map their names to directories in inputs.projects."
        ]);
    }
    // Present, also when the tables were found rather than declared.
    let mut extraction = extraction(SCHEMA, graph.entities, graph.relationships, Some(metadata));
    extraction["presence"] = json!("present");
    Ok(extraction)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_inputs_and_rejects_invalid_ones() {
        let options = options(&json!({"detail": "type", "packages": ["org.junit.*", "org.mockito."],
            "projects": {"Larkspur Core": "larkspur-core"}}))
        .unwrap();
        assert_eq!(options.detail, Detail::Type);
        assert_eq!(options.packages, ["org.junit", "org.mockito"]);
        assert_eq!(options.projects["Larkspur Core"], "larkspur-core");
        assert!(super::options(&json!({"detail": "method"})).is_err());
        assert!(super::options(&json!({"projects": ["x"]})).is_err());
    }
}
