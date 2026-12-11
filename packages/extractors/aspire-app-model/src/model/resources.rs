//! The resources `Add*` calls add, and what their arguments say about them.

use super::values::{argument, is_true};
use super::{Evaluator, Resource, Value};
use crate::kinds;
use crate::parse::Arg;
use serde_json::{Map, Value as Json, json};
use std::collections::BTreeMap;

/// Joins the tests of nested conditional compilation branches in a resource's key, outermost first.
const BRANCH_TEST_SEPARATOR: &str = " / ";

impl Evaluator<'_, '_> {
    /// A resource's key, which is its entity's ID and label. One added under an undecided conditional compilation
    /// branch is that branch's, keyed by the branch's own test (`db [UseSqlServer]`, `db [else]`; nested branches'
    /// tests outermost first, `db [UseAzure / else]`), whether or not another branch adds one of the same name: its
    /// siblings' tests aren't part of it, so adding or deleting a sibling branch leaves its ID alone (its full
    /// `condition` changes instead). Two branches of different groups with the same test (two `#else`s) that add the
    /// same name are told apart by the later one's full condition (`db [else: !UseRedis]`).
    fn branch_key(&self, name: &str, condition: Option<&str>) -> String {
        let Some(condition) = condition.filter(|_| !self.tests.is_empty()) else {
            return name.to_owned();
        };
        let tests: Vec<&str> = self.tests.iter().map(|(_, test)| test.as_str()).collect();
        let tests = tests.join(BRANCH_TEST_SEPARATOR);
        let key = format!("{name} [{tests}]");
        match self.app.resources.get(&key) {
            Some(existing) if existing.condition.as_deref() != Some(condition) => format!("{name} [{tests}: {condition}]"),
            _ => key,
        }
    }

    /// The resource an `Add*` call adds, as a child of `parent` when it is called on one.
    pub(super) fn add(
        &mut self,
        parent: Option<&str>,
        method: &str,
        generics: &[String],
        args: &[Arg],
        values: &[Value],
        line: usize,
    ) -> Value {
        let Some(at) = argument(args, "name", 0) else {
            return Value::Unknown;
        };
        let name = match &values[at] {
            Value::Str(name) => name.clone(),
            // `AddResource(new GroupResource("tools"))`: a custom resource, named by its constructor's `name`.
            Value::Object(members) if let Some(name) = constructed_name(members) => name,
            _ => {
                self.unresolved(
                    line,
                    format!("{method}: the resource's name `{}` isn't a constant string", args[at].text),
                );
                return Value::Unknown;
            }
        };
        let conditional = self.conditional > 0;
        let condition = (!self.directives.is_empty()).then(|| self.directives.join(" && "));
        let key = self.branch_key(&name, condition.as_deref());
        if let Some(existing) = self.app.resources.get_mut(&key) {
            existing.conditional &= conditional;
        } else {
            let kind = kinds::kind(method);
            let mut data = Map::new();
            data.insert("method".into(), json!(method));
            if let crate::parse::Expr::New {
                type_name: Some(type_name),
                ..
            } = &args[at].value
            {
                data.insert("type".into(), json!(type_name));
            }
            self.describe(&mut data, kind, method, generics, args, values, at);
            self.app.resources.insert(
                key.clone(),
                Resource {
                    condition,
                    kind,
                    data,
                    endpoints: BTreeMap::new(),
                    calls: Vec::new(),
                    conditional,
                    file: self.file.to_owned(),
                    line,
                },
            );
        }
        if let Some(parent) = parent {
            self.edge("parent", &key, parent, method.to_owned());
        }
        // Resources passed to it, such as a server's password parameter.
        for (index, (arg, value)) in args.iter().zip(values).enumerate() {
            if index == at {
                continue;
            }
            let label = arg.name.clone().unwrap_or_else(|| format!("argument {}", index + 1));
            self.link("references", &key, value, |_| format!("{method}({label})"));
        }
        Value::Resource(key)
    }

    /// What an `Add*` call's arguments say about the resource it adds.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn describe(
        &self,
        data: &mut Map<String, Json>,
        kind: &str,
        method: &str,
        generics: &[String],
        args: &[Arg],
        values: &[Value],
        name_at: usize,
    ) {
        let constant = |name: &str, position: usize| -> Option<String> {
            argument(args, name, position).and_then(|at| match &values[at] {
                Value::Str(text) => Some(text.clone()),
                _ => None,
            })
        };
        match (kind, method) {
            ("project", _) => {
                if let Some(type_name) = generics.first() {
                    let class = type_name.strip_prefix("global::").unwrap_or(type_name);
                    match self.app.projects.get(class.strip_prefix("Projects.").unwrap_or(class)) {
                        Some(path) => data.insert("project".into(), json!(path)),
                        None => data.insert("projectType".into(), json!(class)),
                    };
                } else if let Some(path) = constant("projectPath", 1).or_else(|| constant("path", 1)) {
                    data.insert("project".into(), json!(self.app.project_file(&self.path(&path))));
                }
            }
            (_, "AddContainer") => {
                if let Some(image) = constant("image", 1) {
                    let tag = constant("tag", 2);
                    data.insert(
                        "image".into(),
                        json!(match tag {
                            Some(tag) => format!("{image}:{tag}"),
                            None => image,
                        }),
                    );
                }
            }
            (_, "AddDockerfile") => {
                if let Some(context) = constant("contextPath", 1) {
                    data.insert("build".into(), json!(self.path(&context)));
                }
                if let Some(dockerfile) = constant("dockerfilePath", 2) {
                    data.insert("dockerfile".into(), json!(dockerfile));
                }
            }
            (_, "AddExecutable") => {
                if let Some(command) = constant("command", 1) {
                    data.insert("command".into(), json!(command));
                }
                if let Some(directory) = constant("workingDirectory", 2) {
                    data.insert("workingDirectory".into(), json!(self.path(&directory)));
                }
            }
            ("parameter", _) => {
                let secret = argument(args, "secret", usize::MAX)
                    .map(|at| &args[at])
                    .or_else(|| (args.len() == 2 && args[1].name.is_none()).then(|| &args[1]))
                    .is_some_and(|arg| is_true(&arg.value));
                if secret {
                    data.insert("secret".into(), json!(true));
                }
            }
            // A connection string's value, like a parameter's, is never read.
            ("connection-string", _) => {}
            _ => {
                let arguments: Vec<String> = args
                    .iter()
                    .zip(values)
                    .enumerate()
                    .filter(|(index, _)| *index != name_at)
                    .filter_map(|(_, (arg, value))| match value {
                        Value::Str(text) => Some(match &arg.name {
                            Some(name) => format!("{name}: {text}"),
                            None => text.clone(),
                        }),
                        _ => None,
                    })
                    .collect();
                if !arguments.is_empty() {
                    data.insert("arguments".into(), json!(arguments));
                }
            }
        }
    }
}

/// The name a custom resource's constructor is given: its `name` argument, else its only constant string.
fn constructed_name(members: &[(Option<String>, Value)]) -> Option<String> {
    // A `name` argument is the name only when it is a constant string; otherwise the name is unresolved.
    if let Some((_, value)) = members
        .iter()
        .find(|(member, _)| matches!(member.as_deref(), Some("name" | "Name")))
    {
        return match value {
            Value::Str(name) => Some(name.clone()),
            _ => None,
        };
    }
    let mut strings = members.iter().filter_map(|(_, value)| match value {
        Value::Str(text) => Some(text.clone()),
        _ => None,
    });
    let first = strings.next()?;
    strings.next().is_none().then_some(first)
}
