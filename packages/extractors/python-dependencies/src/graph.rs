//! The dependency graph: projects, the locked packages they reach (following
//! each package's extras only where something requests them), stable
//! identities that leave versions out, and the relationships between them.

use crate::model::{DEV, Declaration, Dependency, Locked, Lockfile, OPTIONAL};
use anyhow::{Result, bail};
use serde_json::{Value, json};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

/// A project: the root, or a uv workspace member.
pub(crate) struct Project {
    /// The normalized name; `None` for a project without one (requirements files alone, or a virtual workspace root).
    pub name: Option<String>,
    /// The name as written.
    pub label: Option<String>,
    /// Its directory relative to the root; empty for the root.
    pub directory: String,
    /// Its `pyproject.toml`'s repository path.
    pub manifest: Option<String>,
    pub version: Option<String>,
    pub declarations: Vec<Declaration>,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Target {
    Project(usize),
    Package(usize),
}

pub(crate) struct Graph {
    pub entities: Vec<Value>,
    pub relationships: Vec<Value>,
    pub unresolved: Vec<Value>,
}

struct Builder<'a> {
    projects: &'a [Project],
    packages: &'a [Locked],
    /// Normalized project name to project.
    named: BTreeMap<&'a str, usize>,
    /// Normalized name to the locked packages that aren't projects.
    by_name: BTreeMap<&'a str, Vec<usize>>,
}

impl Builder<'_> {
    /// What a dependency points at: the pinned package, a project of that name,
    /// the locked copy of the version it names, else every locked copy of the name.
    fn resolve(&self, dependency: &Dependency, pinned: Option<usize>) -> Vec<Target> {
        if let Some(index) = pinned {
            return vec![Target::Package(index)];
        }
        if let Some(project) = self.named.get(dependency.name.as_str()) {
            return vec![Target::Project(*project)];
        }
        let Some(copies) = self.by_name.get(dependency.name.as_str()) else {
            return vec![];
        };
        let exact: Vec<Target> = copies
            .iter()
            .filter(|i| Some(&self.packages[**i].version) == dependency.version.as_ref())
            .map(|i| Target::Package(*i))
            .collect();
        if exact.is_empty() {
            copies.iter().map(|i| Target::Package(*i)).collect()
        } else {
            exact
        }
    }

    /// A package's dependencies with its activated extras' dependencies, each with the extra adding it.
    fn active<'b>(&'b self, index: usize, extras: &'b BTreeSet<String>) -> impl Iterator<Item = (Option<&'b str>, &'b Dependency)> {
        let package = &self.packages[index];
        let always = package.dependencies.iter().map(|d| (None, d));
        let added = extras.iter().flat_map(move |extra| {
            package
                .extras
                .get(extra)
                .into_iter()
                .flatten()
                .map(move |d| (Some(extra.as_str()), d))
        });
        always.chain(added)
    }

    /// Every package the projects reach, with the extras something requests of it.
    fn reached(&self) -> BTreeMap<usize, BTreeSet<String>> {
        let mut reached: BTreeMap<usize, BTreeSet<String>> = BTreeMap::new();
        let mut queue: Vec<(usize, Vec<String>)> = vec![];
        for declaration in self.projects.iter().flat_map(|p| &p.declarations) {
            for target in self.resolve(&declaration.dependency, declaration.pinned) {
                if let Target::Package(index) = target {
                    queue.push((index, declaration.dependency.extras.clone()));
                }
            }
        }
        while let Some((index, extras)) = queue.pop() {
            let first = !reached.contains_key(&index);
            let activated = reached.entry(index).or_default();
            let added: BTreeSet<String> = extras.into_iter().filter(|e| activated.insert(e.clone())).collect();
            let package = &self.packages[index];
            let dependencies = package
                .dependencies
                .iter()
                .filter(|_| first)
                .chain(added.iter().flat_map(|extra| package.extras.get(extra).into_iter().flatten()));
            for dependency in dependencies {
                for target in self.resolve(dependency, None) {
                    if let Target::Package(next) = target {
                        queue.push((next, dependency.extras.clone()));
                    }
                }
            }
        }
        reached
    }
}

/// The graph of `projects` and what `lockfile` resolved for them.
pub(crate) fn build(projects: &[Project], lockfile: Option<&Lockfile>) -> Result<Graph> {
    let (project_ids, owners) = project_identities(projects)?;
    let packages: &[Locked] = lockfile.map_or(&[], |l| &l.packages);
    let named: BTreeMap<&str, usize> = projects
        .iter()
        .enumerate()
        .filter_map(|(i, p)| p.name.as_deref().map(|name| (name, i)))
        .collect();
    let mut by_name: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for (index, package) in packages.iter().enumerate() {
        if !named.contains_key(package.name.as_str()) {
            by_name.entry(&package.name).or_default().push(index);
        }
    }
    let builder = Builder {
        projects,
        packages,
        named,
        by_name,
    };
    let reached = builder.reached();
    let package_ids = identities(&builder, &reached);
    let target_id = |target: Target| match target {
        Target::Project(i) => project_ids[i].clone(),
        Target::Package(i) => package_ids[&i].clone(),
    };
    let target_version = |target: Target| match target {
        Target::Project(i) => projects[i].version.clone(),
        Target::Package(i) => Some(packages[i].version.clone()).filter(|v| !v.is_empty()),
    };

    let mut entities = BTreeMap::new();
    for (index, project) in projects.iter().enumerate() {
        let id = &project_ids[index];
        let label = match (&project.label, project.directory.as_str()) {
            (Some(label), _) => label.clone(),
            (None, "") => "(project root)".to_owned(),
            (None, directory) => directory.to_owned(),
        };
        let mut data = json!({"path":if project.directory.is_empty() {"."} else {&project.directory}});
        if let Some(version) = &project.version {
            data["version"] = json!(version);
        }
        let mut entity = json!({"id":id,"kind":"project","label":label,"data":data,"confidence":"authoritative"});
        if let Some(manifest) = &project.manifest {
            entity["evidence"] = json!([{"kind":"manifest","source":manifest}]);
        }
        entities.insert(id.clone(), entity);
    }
    let lockfile_evidence = json!([{"kind":"lockfile","source":lockfile.map(|l| &l.path)}]);
    for index in reached.keys() {
        let package = &packages[*index];
        let id = &package_ids[index];
        let mut data = json!({});
        if !package.version.is_empty() {
            data["version"] = json!(package.version);
        }
        if let Some(source) = &package.source {
            data["source"] = json!(source);
        }
        entities.insert(
            id.clone(),
            json!({"id":id,"kind":"package","label":package.label,"data":data,"confidence":"authoritative","evidence":lockfile_evidence}),
        );
    }

    // Relationships by the ID their declaration gives them; several share one when a dependency points at several
    // copies of a package, or a list names one package twice for different environments.
    let mut grouped: BTreeMap<String, Vec<(Vec<String>, Value)>> = BTreeMap::new();
    let mut unresolved = vec![];
    let mut relate = |parts: Vec<String>, from: &str, to: String, data: Value, label: Option<&String>, evidence: &Value| {
        let mut relationship =
            json!({"from":from,"to":to,"kind":data["type"],"data":data,"confidence":"authoritative","evidence":evidence});
        if let Some(label) = label {
            relationship["label"] = json!(label);
        }
        grouped
            .entry(format!("dependency:{}", json!(parts)))
            .or_default()
            .push((parts, relationship));
    };
    for (index, project) in projects.iter().enumerate() {
        let from = &project_ids[index];
        for declaration in &project.declarations {
            let dependency = &declaration.dependency;
            let mut parts = vec![owners[index].clone(), declaration.kind.to_owned()];
            parts.extend(declaration.group.clone().or_else(|| declaration.file.clone()));
            parts.push(dependency.name.clone());
            let mut targets = builder.resolve(dependency, declaration.pinned);
            let mut data = data(declaration.kind, dependency);
            match declaration.kind {
                OPTIONAL => data["extra"] = json!(declaration.group),
                DEV => data["group"] = json!(declaration.group),
                _ => {}
            }
            if let Some(file) = &declaration.file {
                data["file"] = json!(file);
            }
            if targets.is_empty() {
                if lockfile.is_some() {
                    unresolved.push(json!(parts));
                }
                let id = format!("package:{}", dependency.name);
                entities
                    .entry(id.clone())
                    .or_insert_with(|| json!({"id":id,"kind":"package","label":dependency.name,"data":{},"confidence":"authoritative"}));
                relate(parts, from, id, data, dependency.specifier.as_ref(), &declaration.evidence);
                continue;
            }
            targets.sort();
            for target in targets {
                let mut data = data.clone();
                if let Some(version) = target_version(target) {
                    data["resolved"] = json!(version);
                }
                relate(
                    parts.clone(),
                    from,
                    target_id(target),
                    data,
                    dependency.specifier.as_ref(),
                    &declaration.evidence,
                );
            }
        }
    }
    for (index, extras) in &reached {
        let from = &package_ids[index];
        for (extra, dependency) in builder.active(*index, extras) {
            let kind = if extra.is_some() { OPTIONAL } else { crate::model::DEPENDENCIES };
            let mut parts = vec![from.clone(), kind.to_owned()];
            parts.extend(extra.map(str::to_owned));
            parts.push(dependency.name.clone());
            let targets = builder.resolve(dependency, None);
            if targets.is_empty() {
                unresolved.push(json!(parts));
                continue;
            }
            let mut data = data(kind, dependency);
            if let Some(extra) = extra {
                data["extra"] = json!(extra);
            }
            for target in targets {
                relate(
                    parts.clone(),
                    from,
                    target_id(target),
                    data.clone(),
                    dependency.specifier.as_ref(),
                    &lockfile_evidence,
                );
            }
        }
    }
    // Of relationships sharing an ID, the one to the copy with the plain ID keeps it and the others add their target, so
    // IDs don't depend on the order the lockfile lists copies in.
    let mut relationships = BTreeMap::new();
    for (id, mut group) in grouped {
        group.sort_by(|(_, a), (_, b)| {
            let to = |r: &Value| r["to"].as_str().unwrap_or_default().to_owned();
            (to(a).len(), to(a)).cmp(&(to(b).len(), to(b)))
        });
        for (position, (mut parts, mut relationship)) in group.into_iter().enumerate() {
            let id = if position == 0 {
                id.clone()
            } else {
                parts.push(relationship["to"].as_str().unwrap_or_default().to_owned());
                format!("dependency:{}", json!(parts))
            };
            relationship["id"] = json!(id);
            relationships.insert(id, relationship);
        }
    }
    Ok(Graph {
        entities: entities.into_values().collect(),
        relationships: relationships.into_values().collect(),
        unresolved,
    })
}

/// A relationship's data: its kind, the requested specifier, the extras it requests and its marker.
fn data(kind: &str, dependency: &Dependency) -> Value {
    let mut data = json!({"type":kind});
    if let Some(specifier) = &dependency.specifier {
        data["version"] = json!(specifier);
    }
    if !dependency.extras.is_empty() {
        data["extras"] = json!(dependency.extras);
    }
    if let Some(marker) = &dependency.marker {
        data["marker"] = json!(marker);
    }
    data
}

/// Each project's ID and the owner its relationships' IDs name: `project:<name>`
/// owned by its name; a root without a name is `project-root`, owned by `.`;
/// a member without one is `project:./<directory>`, owned by `./<directory>`.
fn project_identities(projects: &[Project]) -> Result<(Vec<String>, Vec<String>)> {
    let mut seen: BTreeMap<&str, &Project> = BTreeMap::new();
    let (mut ids, mut owners) = (vec![], vec![]);
    for project in projects {
        let owner = match (&project.name, project.directory.as_str()) {
            (Some(name), _) => {
                if let Some(other) = seen.insert(name, project) {
                    bail!(
                        "Two Python projects are named {name}: {} and {}. Projects are identified by name, so each needs its own",
                        other.manifest.as_deref().unwrap_or("."),
                        project.manifest.as_deref().unwrap_or(".")
                    );
                }
                name.clone()
            }
            (None, "") => {
                ids.push("project-root".to_owned());
                owners.push(".".to_owned());
                continue;
            }
            (None, directory) => format!("./{directory}"),
        };
        ids.push(format!("project:{owner}"));
        owners.push(owner);
    }
    Ok((ids, owners))
}

/// Stable IDs for the reached packages that leave the version out, so an
/// upgrade is one modified package: `package:<name>`. When a name is locked at
/// several versions at once (uv forks the resolution by Python version or
/// platform), the copy most packages depend on keeps `package:<name>` (the
/// lowest version of those tied), so the copy already there keeps its ID when
/// another version appears beside it, and each other copy is
/// `package:<name>@<line>` by compatible line, or by full version if two share one.
fn identities(builder: &Builder, reached: &BTreeMap<usize, BTreeSet<String>>) -> BTreeMap<usize, String> {
    let mut dependents: BTreeMap<usize, usize> = BTreeMap::new();
    let declared = builder
        .projects
        .iter()
        .flat_map(|p| &p.declarations)
        .flat_map(|d| builder.resolve(&d.dependency, d.pinned));
    let transitive = reached
        .iter()
        .flat_map(|(index, extras)| builder.active(*index, extras).map(|(_, d)| d).collect::<Vec<_>>())
        .flat_map(|d| builder.resolve(d, None));
    for target in declared.chain(transitive) {
        if let Target::Package(index) = target {
            *dependents.entry(index).or_default() += 1;
        }
    }
    let packages = builder.packages;
    let mut by_name: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for index in reached.keys() {
        by_name.entry(&packages[*index].name).or_default().push(*index);
    }
    let mut ids = BTreeMap::new();
    for (name, indexes) in by_name {
        let count = |index: &usize| dependents.get(index).copied().unwrap_or(0);
        let primary = indexes
            .iter()
            .copied()
            .min_by(|a, b| {
                count(b)
                    .cmp(&count(a))
                    .then_with(|| compare_versions(&packages[*a].version, &packages[*b].version))
            })
            .expect("a name has a package");
        ids.insert(primary, format!("package:{name}"));
        let lines: BTreeSet<String> = indexes.iter().map(|i| compatible_line(&packages[*i].version)).collect();
        for index in indexes.iter().copied().filter(|index| *index != primary) {
            let version = &packages[index].version;
            let suffix = if lines.len() == indexes.len() {
                compatible_line(version)
            } else {
                version.clone()
            };
            ids.insert(index, format!("package:{name}@{suffix}"));
        }
    }
    ids
}

/// The release line versions are told apart by: the major version, or `0.<minor>` before 1.0.
fn compatible_line(version: &str) -> String {
    let release = version.split(['+', '!']).next_back().unwrap_or(version);
    let parts: Vec<&str> = release
        .split('.')
        .map(|part| part.trim_end_matches(|c: char| !c.is_ascii_digit()))
        .collect();
    match parts.as_slice() {
        ["0", minor, ..] => format!("0.{minor}"),
        [major, ..] if !major.is_empty() => (*major).to_owned(),
        _ => version.to_owned(),
    }
}

/// A PEP 440 version's ordering key: epoch, release, then development releases
/// before pre-releases (`a`, `b`, `rc`) before the release before its post-releases.
fn version_key(version: &str) -> Option<(u64, Vec<u64>, (u8, u8, u64), Option<u64>, (bool, u64))> {
    let version = version.trim().to_ascii_lowercase();
    let version = version.split('+').next().unwrap_or_default();
    let (epoch, version) = match version.split_once('!') {
        Some((epoch, rest)) => (epoch.parse().ok()?, rest),
        None => (0, version),
    };
    let end = version.find(|c: char| !(c.is_ascii_digit() || c == '.')).unwrap_or(version.len());
    let mut release: Vec<u64> = version[..end]
        .trim_end_matches('.')
        .split('.')
        .map(|part| part.parse().ok())
        .collect::<Option<_>>()?;
    while release.len() > 1 && release.last() == Some(&0) {
        release.pop();
    }
    let rest = version[end..].trim_start_matches(['.', '-', '_']);
    let number = |text: &str| text.trim_start_matches(['.', '-', '_']).parse::<u64>().unwrap_or(0);
    let (mut pre, mut post, mut dev) = (None, None, None);
    let mut remaining = rest;
    while !remaining.is_empty() {
        let letters = remaining
            .find(|c: char| c.is_ascii_digit() || matches!(c, '.' | '-' | '_'))
            .unwrap_or(remaining.len());
        let (word, tail) = remaining.split_at(letters);
        let digits_end = tail
            .trim_start_matches(['.', '-', '_'])
            .find(|c: char| !c.is_ascii_digit())
            .map_or(tail.len(), |i| i + tail.len() - tail.trim_start_matches(['.', '-', '_']).len());
        let value = number(&tail[..digits_end]);
        match word {
            "a" | "alpha" => pre = Some((0, value)),
            "b" | "beta" => pre = Some((1, value)),
            "rc" | "c" | "pre" | "preview" => pre = Some((2, value)),
            "post" | "rev" | "r" | "" => post = Some(value),
            "dev" => dev = Some(value),
            _ => return None,
        }
        remaining = tail[digits_end..].trim_start_matches(['.', '-', '_']);
    }
    let phase = match (pre, post, dev) {
        (None, None, Some(_)) => (0, 0, 0),
        (Some((rank, n)), _, _) => (1, rank, n),
        _ => (2, 0, 0),
    };
    Some((epoch, release, phase, post, (dev.is_none(), dev.unwrap_or(0))))
}

/// Two versions in PEP 440 order; versions that aren't PEP 440, and ties, by text.
fn compare_versions(a: &str, b: &str) -> Ordering {
    match (version_key(a), version_key(b)) {
        (Some(left), Some(right)) => left.cmp(&right),
        _ => Ordering::Equal,
    }
    .then_with(|| a.cmp(b))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_follow_pep_440() {
        for (lower, higher) in [
            ("1.0.dev1", "1.0a1"),
            ("1.0a1", "1.0b2"),
            ("1.0b2", "1.0rc1"),
            ("1.0rc1", "1.0"),
            ("1.0", "1.0.post1"),
            ("1.0", "1.0.1"),
            ("2.0", "10.0"),
            ("1.0.post1.dev0", "1.0.post1"),
            ("2024.10", "1!0.1"),
        ] {
            assert_eq!(compare_versions(lower, higher), Ordering::Less, "{lower} < {higher}");
        }
        assert_eq!(version_key("1.0"), version_key("1.0.0"));
    }

    #[test]
    fn copies_are_told_apart_by_their_line() {
        assert_eq!(compatible_line("2.1.3"), "2");
        assert_eq!(compatible_line("0.27.2"), "0.27");
        assert_eq!(compatible_line("2024.10.1"), "2024");
        assert_eq!(compatible_line("1!3.0"), "3");
    }
}
