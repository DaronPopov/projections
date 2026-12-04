//! What the manifests and lockfiles say, read into one shape for every
//! manager: locked packages, and the dependencies projects declare.

use serde_json::Value;
use std::collections::BTreeMap;

/// One dependency as a manifest or lockfile records it.
#[derive(Clone, Debug, Default)]
pub(crate) struct Dependency {
    /// The normalized package name.
    pub name: String,
    /// The exact version, when the lockfile names which of several locked copies it means (uv).
    pub version: Option<String>,
    /// The requested version specifier as written (`>=1.2,<2`, Poetry's `^1.2`).
    pub specifier: Option<String>,
    /// Extras requested of the target (`httpx[http2]`).
    pub extras: Vec<String>,
    /// The environment marker, recorded but not evaluated.
    pub marker: Option<String>,
}

/// One locked (or, for requirements files, pinned) package.
#[derive(Debug, Default)]
pub(crate) struct Locked {
    /// The normalized name.
    pub name: String,
    /// The name as the lockfile writes it.
    pub label: String,
    pub version: String,
    /// Where it comes from: a registry URL, `git+…`, or a local path.
    pub source: Option<String>,
    /// Its own dependencies, installed whenever it is.
    pub dependencies: Vec<Dependency>,
    /// The dependencies each of its extras adds.
    pub extras: BTreeMap<String, Vec<Dependency>>,
}

/// `dependencies`, an extra's `optionalDependencies`, or a dependency group's `devDependencies`.
pub(crate) const DEPENDENCIES: &str = "dependencies";
pub(crate) const OPTIONAL: &str = "optionalDependencies";
pub(crate) const DEV: &str = "devDependencies";

/// A dependency a project declares.
#[derive(Clone, Debug)]
pub(crate) struct Declaration {
    pub kind: &'static str,
    /// The extra (`optionalDependencies`) or dependency group (`devDependencies`) declaring it.
    pub group: Option<String>,
    /// The requirements file declaring it.
    pub file: Option<String>,
    pub dependency: Dependency,
    /// The pinned package a requirements file names, as an index into the lockfile's packages.
    pub pinned: Option<usize>,
    pub evidence: Value,
}

/// A lockfile, or the requirements files standing in for one.
#[derive(Default)]
pub(crate) struct Lockfile {
    /// The lockfile's path, or the first requirements file's.
    pub path: String,
    pub version: Option<Value>,
    pub packages: Vec<Locked>,
    /// What the lockfile records each project it locks declaring (uv), by normalized project name.
    pub projects: BTreeMap<String, Vec<Declaration>>,
    /// What the lockfile records the root declaring when the root has no name: a virtual uv workspace
    /// root's dependency groups, or a requirements file's direct requirements.
    pub root: Vec<Declaration>,
    /// Requirement lines that aren't in the graph, `[file, line]`.
    pub skipped: Vec<Value>,
}
