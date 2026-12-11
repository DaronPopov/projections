//! How much of each package is drawn: its entry functions, or the package alone.

use anyhow::{Result, bail};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

/// `inputs.detail`: what each package draws. It never depends on the module's size: a comparison's revisions are
/// extracted one at a time, and a package graph merges every call between two packages into one relationship, so the
/// changes a pull request makes (which functions call what) would vanish from a large module's comparison. The
/// architecture renderer collapses unchanged boundaries in a large comparison instead.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Detail {
    Functions,
    Packages,
}

impl Detail {
    pub fn read(inputs: &Value) -> Result<Self> {
        Ok(match inputs.get("detail").and_then(Value::as_str) {
            None if inputs.get("detail").is_none_or(Value::is_null) => Detail::Functions,
            Some("functions") => Detail::Functions,
            Some("packages") => Detail::Packages,
            _ => bail!("inputs.detail must be functions or packages"),
        })
    }

    pub fn name(self) -> &'static str {
        match self {
            Detail::Functions => "functions",
            Detail::Packages => "packages",
        }
    }
}

/// The graph with each package standing for the functions it contains: their relationships join the package, those
/// within one package are dropped, and a relationship's `data` stays only where every one it joins agrees.
pub fn packages(entities: Vec<Value>, relationships: Vec<Value>) -> (Vec<Value>, Vec<Value>) {
    let package: BTreeMap<String, String> = relationships
        .iter()
        .filter(|relationship| {
            relationship["kind"] == "contains" && relationship["from"].as_str().is_some_and(|from| from.starts_with("package:"))
        })
        .filter_map(|relationship| Some((relationship["to"].as_str()?.to_owned(), relationship["from"].as_str()?.to_owned())))
        .collect();
    let mut entities: Vec<Value> = entities
        .into_iter()
        .filter(|entity| entity["id"].as_str().is_none_or(|id| !package.contains_key(id)))
        .collect();
    entities.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    let mut joined: BTreeMap<(String, String, String), Option<Value>> = BTreeMap::new();
    let mut kept = Vec::new();
    for relationship in relationships {
        let (Some(kind), Some(from), Some(to)) = (
            relationship["kind"].as_str(),
            relationship["from"].as_str(),
            relationship["to"].as_str(),
        ) else {
            continue;
        };
        if kind == "contains" && package.contains_key(to) {
            continue;
        }
        let (from, to) = (
            package.get(from).map_or(from, String::as_str),
            package.get(to).map_or(to, String::as_str),
        );
        if !package.contains_key(relationship["from"].as_str().unwrap_or_default())
            && !package.contains_key(relationship["to"].as_str().unwrap_or_default())
        {
            kept.push(relationship);
            continue;
        }
        if from == to {
            continue;
        }
        let data = relationship.get("data").cloned();
        joined
            .entry((kind.to_owned(), from.to_owned(), to.to_owned()))
            .and_modify(|agreed| {
                if *agreed != data {
                    *agreed = None;
                }
            })
            .or_insert(data);
    }
    let mut seen: BTreeSet<String> = kept
        .iter()
        .filter_map(|relationship| relationship["id"].as_str().map(str::to_owned))
        .collect();
    for ((kind, from, to), data) in joined {
        let id = format!("{kind}:{from}->{to}");
        if !seen.insert(id.clone()) {
            continue;
        }
        let mut relationship = json!({"id": id, "kind": kind, "from": from, "to": to});
        if let Some(data) = data {
            relationship["data"] = data;
        }
        kept.push(relationship);
    }
    kept.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    (entities, kept)
}
