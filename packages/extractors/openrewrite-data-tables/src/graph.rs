//! The graph the tables describe: each source file's uses of external packages
//! (or types), grouped in its build module, and each build project's
//! dependencies.

use crate::tables::{Read, Table};
use projections_extractor_sdk::{key, relationship};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Detail {
    /// Sources use packages; the types and members each uses are the relationship's data.
    Package,
    /// Sources use types, drawn inside their packages; the members each uses are the relationship's data.
    Type,
}

pub struct Options {
    pub detail: Detail,
    /// Package prefixes to keep; empty keeps every package.
    pub packages: Vec<String>,
    /// Build project names (as `DependenciesInUse` reports them) to module directories.
    pub projects: BTreeMap<String, String>,
    /// The definition's project, repository-relative (empty for the root).
    pub project: String,
    /// The directory the tables' source paths are relative to, repository-relative
    /// (empty for the root): `inputs.root`, the project by default.
    pub root: String,
}

pub struct Graph {
    pub entities: Vec<Value>,
    pub relationships: Vec<Value>,
    /// Rows left out: their type is unresolved (no package), or their project matches no module.
    pub unattributed: BTreeSet<String>,
    pub unplaced: BTreeSet<String>,
}

/// A type's binary name without type arguments or array brackets.
fn type_name(raw: &str) -> &str {
    let name = raw.split('<').next().unwrap_or_default().trim();
    name.trim_end_matches("[]")
}

/// The package of a fully qualified binary name (`a.b.C$D` is in `a.b`), or `None` when it has none.
fn package_of(name: &str) -> Option<&str> {
    let outer = name.split('$').next().unwrap_or_default();
    outer
        .rsplit_once('.')
        .map(|(package, _)| package)
        .filter(|package| !package.is_empty())
}

/// A type's name within its package, nested types joined with `.`.
fn simple_name(name: &str) -> String {
    let package = package_of(name).map_or(0, |package| package.len() + 1);
    name[package..].replace('$', ".")
}

/// The repository-relative `path` relative to the repository-relative directory
/// `project`: `..` segments for a path outside it.
fn relative_to(project: &str, path: &str) -> String {
    let project: Vec<&str> = project.split('/').filter(|part| !part.is_empty()).collect();
    let path: Vec<&str> = path.split('/').filter(|part| !part.is_empty()).collect();
    let common = project.iter().zip(&path).take_while(|(a, b)| a == b).count();
    let mut parts = vec![".."; project.len() - common];
    parts.extend(&path[common..]);
    parts.join("/")
}

/// The build module a source file belongs to: the directory before its `src/`, `.` for the root.
fn module_of(source: &str) -> &str {
    if source.starts_with("src/") {
        return ".";
    }
    match source.find("/src/") {
        Some(end) => &source[..end],
        None => ".",
    }
}

fn source_set(source: &str) -> &'static str {
    let path = format!("/{source}");
    if ["/src/test/", "/src/testFixtures/", "/src/integrationTest/", "/src/it/"]
        .iter()
        .any(|marker| path.contains(marker))
    {
        "test"
    } else {
        "main"
    }
}

fn kept(package: &str, prefixes: &[String]) -> bool {
    prefixes.is_empty()
        || prefixes
            .iter()
            .any(|prefix| package == prefix || package.starts_with(&format!("{prefix}.")))
}

/// One value, or the sorted list when the rows disagree.
fn one_or_many(data: &mut Map<String, Value>, one: &str, many: &str, values: &BTreeSet<String>) {
    match values.len() {
        0 => {}
        1 => {
            data.insert(one.into(), json!(values.iter().next()));
        }
        _ => {
            data.insert(many.into(), json!(values));
        }
    }
}

pub fn build(tables: &[Read], options: &Options) -> Graph {
    let mut entities: BTreeMap<String, Value> = BTreeMap::new();
    let mut relationships: BTreeMap<String, Value> = BTreeMap::new();
    let mut unattributed = BTreeSet::new();

    // Each source file's uses: the types it names, with the members it calls on each.
    let mut uses: BTreeMap<String, BTreeMap<String, BTreeSet<String>>> = BTreeMap::new();
    // Every source row's module, before any filter: where build projects may be placed.
    let mut modules: BTreeSet<String> = BTreeSet::new();
    for read in tables {
        for row in &read.rows {
            let (source, type_name, member) = match read.table {
                Table::TypeUses => (&row[0], type_name(&row[1]), None),
                Table::MethodCalls => (&row[0], type_name(&row[1]), Some(row[2].as_str())),
                Table::DependenciesInUse => continue,
            };
            // OpenRewrite writes `Path.toString()`, so tables exported on Windows use `\`.
            let source = source.replace('\\', "/");
            // Read from `root`, then made project-relative; a path leaving the repository names no source.
            let Ok(source) = projections_extractor_sdk::project_path(&options.root, &source) else {
                continue;
            };
            let source = relative_to(&options.project, &source);
            let source = source.as_str();
            if source.is_empty() {
                continue;
            }
            modules.insert(module_of(source).to_owned());
            if type_name.is_empty() {
                continue;
            }
            let Some(package) = package_of(type_name) else {
                unattributed.insert(type_name.to_owned());
                continue;
            };
            if !kept(package, &options.packages) {
                continue;
            }
            let members = uses.entry(source.to_owned()).or_default().entry(type_name.to_owned()).or_default();
            if let Some(member) = member.filter(|member| !member.is_empty()) {
                members.insert(member.to_owned());
            }
        }
    }

    let module = |entities: &mut BTreeMap<String, Value>, directory: &str| {
        let id = key(&["module", directory]);
        entities
            .entry(id.clone())
            .or_insert_with(|| json!({"id": id, "kind": "module", "label": directory}));
        id
    };
    let contains = |relationships: &mut BTreeMap<String, Value>, from: &str, to: &str| {
        let edge = relationship("contains", from, to);
        relationships.insert(edge["id"].as_str().unwrap().to_owned(), edge);
    };

    for (source, types) in &uses {
        let module_id = module(&mut entities, module_of(source));
        let source_id = key(&["source", source]);
        let set = source_set(source);
        let label = crate::basename(source);
        let label = label.rsplit_once('.').map_or(label, |(stem, _)| stem);
        entities.insert(
            source_id.clone(),
            json!({"id": source_id, "kind": if set == "test" { "test-source" } else { "source" }, "label": label,
                   "data": {"sourceSet": set}, "evidence": [{"kind": "file", "source": source}]}),
        );
        contains(&mut relationships, &module_id, &source_id);

        // Per used package (or type): the types used and the members called.
        let mut targets: BTreeMap<String, (BTreeSet<String>, BTreeSet<String>)> = BTreeMap::new();
        for (name, members) in types {
            let package = package_of(name).unwrap_or_default();
            let simple = simple_name(name);
            let package_id = key(&["package", package]);
            entities
                .entry(package_id.clone())
                .or_insert_with(|| json!({"id": package_id, "kind": "package", "label": package}));
            let target = match options.detail {
                Detail::Package => package_id,
                Detail::Type => {
                    let type_id = key(&["type", name]);
                    entities
                        .entry(type_id.clone())
                        .or_insert_with(|| json!({"id": type_id, "kind": "type", "label": simple, "data": {"qualifiedName": name}}));
                    contains(&mut relationships, &package_id, &type_id);
                    type_id
                }
            };
            let (used, called) = targets.entry(target).or_default();
            used.insert(simple.clone());
            for member in members {
                called.insert(match options.detail {
                    Detail::Package => format!("{simple}.{member}"),
                    Detail::Type => member.clone(),
                });
            }
        }
        for (target, (used, called)) in targets {
            let mut edge = relationship("uses", &source_id, &target);
            let mut data = Map::new();
            if options.detail == Detail::Package {
                data.insert("types".into(), json!(used));
            }
            if !called.is_empty() {
                data.insert("members".into(), json!(called));
            }
            if !data.is_empty() {
                edge["data"] = Value::Object(data);
            }
            relationships.insert(edge["id"].as_str().unwrap().to_owned(), edge);
        }
    }

    // Dependencies, per build project.
    let dependency_rows: Vec<&Vec<String>> = tables
        .iter()
        .filter(|read| read.table == Table::DependenciesInUse)
        .flat_map(|read| &read.rows)
        .collect();
    let project_names: BTreeSet<&str> = dependency_rows.iter().map(|row| row[0].as_str()).collect();
    let mut unplaced = BTreeSet::new();
    let place = |name: &str| -> Option<String> {
        if let Some(directory) = options.projects.get(name) {
            return Some(directory.trim_start_matches("./").trim_end_matches('/').to_owned())
                .map(|directory| if directory.is_empty() { ".".to_owned() } else { directory });
        }
        // Only an unambiguous directory name places a project; `projects` settles the rest.
        let mut named = modules.iter().filter(|directory| crate::basename(directory) == name);
        if let (Some(directory), None) = (named.next(), named.next()) {
            return Some(directory.clone());
        }
        (project_names.len() == 1 && modules.len() == 1).then(|| modules.iter().next().unwrap().clone())
    };
    // Per project and artifact: the versions, scopes and source sets its rows report.
    type Facts = (BTreeSet<String>, BTreeSet<String>);
    let mut dependencies: BTreeMap<(&str, String, String), Facts> = BTreeMap::new();
    let mut versions: BTreeMap<(String, String), BTreeSet<String>> = BTreeMap::new();
    for row in &dependency_rows {
        let [project, _source_set, group, artifact, version, scope] = [0, 1, 2, 3, 4, 5].map(|i| row[i].as_str());
        if project.is_empty() || group.is_empty() || artifact.is_empty() {
            continue;
        }
        let facts = dependencies.entry((project, group.to_owned(), artifact.to_owned())).or_default();
        if !version.is_empty() {
            facts.0.insert(version.to_owned());
            versions
                .entry((group.to_owned(), artifact.to_owned()))
                .or_default()
                .insert(version.to_owned());
        }
        if !scope.is_empty() {
            facts.1.insert(scope.to_owned());
        }
    }
    for ((project, group, artifact), (project_versions, scopes)) in dependencies {
        let project_id = key(&["project", project]);
        if !entities.contains_key(&project_id) {
            entities.insert(project_id.clone(), json!({"id": project_id, "kind": "project", "label": project}));
            match place(project) {
                Some(directory) => {
                    let module_id = module(&mut entities, &directory);
                    contains(&mut relationships, &module_id, &project_id);
                }
                None => {
                    unplaced.insert(project.to_owned());
                }
            }
        }
        let artifact_id = key(&["artifact", &group, &artifact]);
        entities.entry(artifact_id.clone()).or_insert_with(|| {
            let mut data = Map::new();
            if let Some(versions) = versions.get(&(group.clone(), artifact.clone())) {
                one_or_many(&mut data, "version", "versions", versions);
            }
            json!({"id": artifact_id, "kind": "artifact", "label": format!("{group}:{artifact}"), "data": data})
        });
        let mut edge = relationship("depends-on", &project_id, &artifact_id);
        let mut data = Map::new();
        one_or_many(&mut data, "version", "versions", &project_versions);
        one_or_many(&mut data, "scope", "scopes", &scopes);
        edge["data"] = Value::Object(data);
        relationships.insert(edge["id"].as_str().unwrap().to_owned(), edge);
    }

    Graph {
        entities: entities.into_values().collect(),
        relationships: relationships.into_values().collect(),
        unattributed,
        unplaced,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_packages_modules_and_source_sets() {
        assert_eq!(type_name("java.util.List<java.lang.String>[]"), "java.util.List");
        assert_eq!(package_of("org.junit.rules.TemporaryFolder$Builder"), Some("org.junit.rules"));
        assert_eq!(package_of("Unknown"), None);
        assert_eq!(simple_name("org.junit.rules.TemporaryFolder$Builder"), "TemporaryFolder.Builder");
        assert_eq!(module_of("core/src/main/java/a/B.java"), "core");
        assert_eq!(module_of("src/test/java/a/B.java"), ".");
        assert_eq!(source_set("core/src/test/java/a/B.java"), "test");
        assert_eq!(source_set("src/main/java/a/B.java"), "main");
        assert!(kept("org.junit.jupiter.api", &["org.junit".into()]));
        assert!(!kept("org.junitx", &["org.junit".into()]));
        assert_eq!(relative_to("", "a/b.java"), "a/b.java");
        assert_eq!(relative_to("app", "app/src/A.java"), "src/A.java");
        assert_eq!(relative_to("app", "core/src/A.java"), "../core/src/A.java");
        assert_eq!(relative_to("apps/web", "apps/core/A.java"), "../core/A.java");
    }

    fn read(table: Table, rows: &[&[&str]]) -> Read {
        Read {
            table,
            path: "t.csv".into(),
            rows: rows.iter().map(|row| row.iter().map(|cell| (*cell).to_owned()).collect()).collect(),
        }
    }

    #[test]
    fn a_package_filter_does_not_move_a_project_into_another_module() {
        let tables = [
            read(
                Table::TypeUses,
                &[
                    &["core/src/test/java/a/ClockTest.java", "org.junit.Test"],
                    &["app/src/main/java/b/App.java", "org.slf4j.Logger"],
                ],
            ),
            read(
                Table::DependenciesInUse,
                &[&["app", "main", "org.slf4j", "slf4j-api", "2.0.17", "compile"]],
            ),
        ];
        let options = Options {
            detail: Detail::Package,
            packages: vec!["org.junit".into()],
            projects: BTreeMap::new(),
            project: String::new(),
            root: String::new(),
        };
        let graph = build(&tables, &options);
        let contains = |from: &str, to: &str| {
            graph
                .relationships
                .iter()
                .any(|r| r["kind"] == "contains" && r["from"] == from && r["to"] == to)
        };
        assert!(contains("module:app", "project:app"));
        assert!(!contains("module:core", "project:app"));
        assert!(graph.unplaced.is_empty());
    }

    #[test]
    fn a_project_name_shared_by_two_module_directories_stays_unplaced() {
        let tables = [
            read(
                Table::TypeUses,
                &[
                    &["apps/core/src/main/java/a/App.java", "org.slf4j.Logger"],
                    &["libs/core/src/main/java/b/Lib.java", "org.slf4j.Logger"],
                ],
            ),
            read(
                Table::DependenciesInUse,
                &[&["core", "main", "org.slf4j", "slf4j-api", "2.0.17", "compile"]],
            ),
        ];
        let mut options = Options {
            detail: Detail::Package,
            packages: vec![],
            projects: BTreeMap::new(),
            project: String::new(),
            root: String::new(),
        };
        let placed = |graph: &Graph| {
            graph
                .relationships
                .iter()
                .filter(|r| r["kind"] == "contains" && r["to"] == "project:core")
                .map(|r| r["from"].as_str().unwrap().to_owned())
                .collect::<Vec<_>>()
        };
        let graph = build(&tables, &options);
        assert!(placed(&graph).is_empty());
        assert!(graph.unplaced.contains("core"));

        options.projects.insert("core".into(), "libs/core".into());
        let graph = build(&tables, &options);
        assert_eq!(placed(&graph), ["module:libs%2Fcore"]);
        assert!(graph.unplaced.is_empty());
    }

    #[test]
    fn reads_windows_paths_and_dependencies_without_a_version() {
        let tables = [
            read(Table::TypeUses, &[&["core\\src\\test\\java\\a\\ClockTest.java", "org.junit.Test"]]),
            read(
                Table::DependenciesInUse,
                &[&["core", "main", "org.example", "bom-managed", "", "test"]],
            ),
        ];
        let options = Options {
            detail: Detail::Package,
            packages: vec![],
            projects: BTreeMap::new(),
            project: String::new(),
            root: String::new(),
        };
        let graph = build(&tables, &options);
        let entity = |id: &str| graph.entities.iter().find(|e| e["id"] == id).unwrap_or_else(|| panic!("no {id}"));
        let source = entity("source:core%2Fsrc%2Ftest%2Fjava%2Fa%2FClockTest.java");
        assert_eq!(source["kind"], "test-source");
        assert_eq!(source["label"], "ClockTest");
        assert!(graph.entities.iter().any(|e| e["id"] == "module:core"));
        let artifact = entity("artifact:org.example:bom-managed");
        assert_eq!(artifact["data"], json!({}));
        let edge = graph.relationships.iter().find(|r| r["kind"] == "depends-on").unwrap();
        assert_eq!(edge["data"], json!({"scope": "test"}));
    }
}
