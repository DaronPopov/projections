//! Requirements files: each `name==version` line is a pinned package and a
//! direct dependency of the project. A requirements file records no graph,
//! except where `pip-compile` or `uv pip compile` annotated each pin with what
//! pulls it in (`# via httpx`); there, pins another pin pulls in are its
//! dependencies, and only pins the input requires are direct.

use crate::model::{DEPENDENCIES, Declaration, Dependency, Locked, Lockfile};
use crate::requirement;
use anyhow::Result;
use projections_extractor_sdk::parent;
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet, VecDeque};

/// One pinned requirement line.
struct Pin {
    name: String,
    label: String,
    version: String,
    extras: Vec<String>,
    marker: Option<String>,
    line: usize,
    /// Packages a `# via` annotation names.
    via: Vec<String>,
    /// Whether the annotation names an input (`-r requirements.in`, `fastapi (pyproject.toml)`).
    required: bool,
}

/// Reads `files` (repository paths) and the files they include with `-r`, each
/// once, in order. `read` returns a file's text, or `None` when the revision
/// doesn't have it.
pub(crate) fn parse(files: &[String], read: &dyn Fn(&str) -> Result<Option<String>>) -> Result<Lockfile> {
    let mut lockfile = Lockfile {
        path: files.first().cloned().unwrap_or_default(),
        ..Lockfile::default()
    };
    let mut queue: VecDeque<String> = files.iter().cloned().collect();
    let mut seen = BTreeSet::new();
    let mut index: BTreeMap<(String, String), usize> = BTreeMap::new();
    while let Some(file) = queue.pop_front() {
        if !seen.insert(file.clone()) {
            continue;
        }
        let Some(text) = read(&file)? else {
            lockfile.skipped.push(json!([file, "(not in this revision)"]));
            continue;
        };
        let (pins, includes, skipped) = lines(&file, &text);
        queue.extend(includes);
        lockfile.skipped.extend(skipped.into_iter().map(|line| json!([file, line])));
        let annotated = pins.iter().any(|pin| !pin.via.is_empty() || pin.required);
        let mut here: BTreeMap<String, usize> = BTreeMap::new();
        for pin in &pins {
            let at = *index.entry((pin.name.clone(), pin.version.clone())).or_insert_with(|| {
                lockfile.packages.push(Locked {
                    name: pin.name.clone(),
                    label: pin.label.clone(),
                    version: pin.version.clone(),
                    ..Locked::default()
                });
                lockfile.packages.len() - 1
            });
            here.insert(pin.name.clone(), at);
        }
        for pin in &pins {
            let pulled_by: Vec<usize> = pin.via.iter().filter_map(|name| here.get(name).copied()).collect();
            let dependency = Dependency {
                name: pin.name.clone(),
                version: Some(pin.version.clone()),
                specifier: Some(format!("=={}", pin.version)),
                extras: pin.extras.clone(),
                marker: pin.marker.clone(),
            };
            for from in &pulled_by {
                let dependencies = &mut lockfile.packages[*from].dependencies;
                if !dependencies.iter().any(|d| d.name == pin.name) {
                    dependencies.push(dependency.clone());
                }
            }
            if !annotated || pin.required || pulled_by.is_empty() {
                lockfile.root.push(Declaration {
                    kind: DEPENDENCIES,
                    group: None,
                    file: Some(file.clone()),
                    dependency,
                    pinned: Some(here[&pin.name]),
                    evidence: json!([{"kind":"requirements","source":file,"location":{"line":pin.line}}]),
                });
            }
        }
    }
    Ok(lockfile)
}

/// A file's pins, the files it includes (`-r`), and the requirement lines it
/// has that aren't pins: ranges, URLs and editable installs.
fn lines(file: &str, text: &str) -> (Vec<Pin>, Vec<String>, Vec<String>) {
    let (mut pins, mut includes, mut skipped) = (Vec::<Pin>::new(), vec![], vec![]);
    // Whether comment lines continue the last pin's `# via` annotation.
    let mut via = false;
    let mut logical = String::new();
    let mut start = 0;
    for (number, raw) in text.lines().enumerate() {
        let trimmed = raw.trim();
        if logical.is_empty() {
            start = number + 1;
        }
        if let Some(comment) = trimmed.strip_prefix('#') {
            let comment = comment.trim();
            let Some(pin) = pins.last_mut() else { continue };
            let items = match comment.strip_prefix("via") {
                Some(rest) if rest.is_empty() || rest.starts_with(' ') => {
                    via = true;
                    rest.trim()
                }
                _ if via => comment,
                _ => continue,
            };
            if items.is_empty() {
                continue;
            }
            if items.starts_with("-r") || items.starts_with("--requirement") || items.contains('(') {
                pin.required = true;
            } else if !items.starts_with('-') {
                pin.via.extend(items.split(',').map(|item| requirement::normalize(item)));
            }
            continue;
        }
        via = false;
        if let Some(continued) = trimmed.strip_suffix('\\') {
            logical.push_str(continued);
            logical.push(' ');
            continue;
        }
        logical.push_str(trimmed);
        let line = std::mem::take(&mut logical);
        // An inline comment starts with whitespace and `#`.
        let line = line.split(" #").next().unwrap_or_default().trim();
        if line.is_empty() {
            continue;
        }
        if let Some(option) = line.strip_prefix('-') {
            let (flag, value) = option
                .split_once([' ', '='])
                .map_or((option, ""), |(flag, value)| (flag, value.trim()));
            match flag {
                "r" | "-requirement" => includes.push(relative(file, value)),
                _ if flag.starts_with('r') && value.is_empty() => includes.push(relative(file, &flag[1..])),
                "e" | "-editable" => skipped.push(line.to_owned()),
                // Constraints, indexes and other options aren't requirements.
                _ => {}
            }
            continue;
        }
        // Per-requirement options (`--hash=…`) follow the requirement.
        let requirement_text = line.split(" --").next().unwrap_or_default().trim();
        let pinned = requirement::parse(requirement_text).and_then(|r| {
            let specifier = r.specifier.as_deref()?;
            let version = specifier
                .strip_prefix("===")
                .or_else(|| specifier.strip_prefix("=="))?
                .trim()
                .to_owned();
            let exact = !version.is_empty() && !version.contains([',', '*', ' ']);
            exact.then_some((version, r))
        });
        match pinned {
            Some((version, r)) => {
                let label = requirement_text
                    .split(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')))
                    .next()
                    .unwrap_or_default()
                    .to_owned();
                pins.push(Pin {
                    name: r.name,
                    label,
                    version,
                    extras: r.extras,
                    marker: r.marker,
                    line: start,
                    via: vec![],
                    required: false,
                });
            }
            None => skipped.push(requirement_text.to_owned()),
        }
    }
    (pins, includes, skipped)
}

/// `include`, named relative to the file including it, as a repository path.
fn relative(file: &str, include: &str) -> String {
    let directory = parent(file);
    let mut parts: Vec<&str> = if directory == "." { vec![] } else { directory.split('/').collect() };
    for part in include.trim().split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            part => parts.push(part),
        }
    }
    parts.join("/")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(files: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Result<Option<String>> {
        move |name| Ok(files.iter().find(|(file, _)| *file == name).map(|(_, text)| (*text).to_owned()))
    }

    fn direct(lockfile: &Lockfile) -> Vec<String> {
        lockfile
            .root
            .iter()
            .map(|d| format!("{} {}", d.dependency.name, d.dependency.version.as_deref().unwrap_or("-")))
            .collect()
    }

    #[test]
    fn pins_are_direct_and_everything_else_is_skipped() {
        let lockfile = parse(
            &["requirements.txt".into()],
            &read(&[
                (
                    "requirements.txt",
                    "# A comment\n--index-url https://example.com/simple\nDjango==5.1.2  # the web framework\nrequests>=2\n-e .\nuvicorn[standard]==0.30.6 ; python_version >= \"3.9\" \\\n    --hash=sha256:abc\n-r requirements/base.txt\ntool @ git+https://example.com/tool.git\n",
                ),
                ("requirements/base.txt", "attrs===24.2.0\n-c ../constraints.txt\n"),
            ]),
        )
        .unwrap();
        assert_eq!(direct(&lockfile), ["django 5.1.2", "uvicorn 0.30.6", "attrs 24.2.0"]);
        assert_eq!(lockfile.packages[0].label, "Django");
        assert_eq!(lockfile.root[1].dependency.extras, ["standard"]);
        assert_eq!(lockfile.root[1].dependency.marker.as_deref(), Some("python_version >= \"3.9\""));
        assert_eq!(lockfile.root[1].evidence[0]["location"]["line"], 6);
        assert_eq!(
            lockfile.skipped,
            [
                json!(["requirements.txt", "requests>=2"]),
                json!(["requirements.txt", "-e ."]),
                json!(["requirements.txt", "tool @ git+https://example.com/tool.git"])
            ]
        );
    }

    #[test]
    fn via_annotations_say_what_pulls_each_pin_in() {
        let lockfile = parse(
            &["requirements.txt".into()],
            &read(&[(
                "requirements.txt",
                "anyio==4.4.0\n    # via\n    #   httpx\n    #   starlette\nfastapi==0.115.0\n    # via -r requirements.in\nhttpx==0.27.0\n    # via app (pyproject.toml)\nidna==3.8\n    # via anyio\nstarlette==0.38.0\n    # via fastapi\nsniffio==1.3.1\n",
            )]),
        )
        .unwrap();
        assert_eq!(direct(&lockfile), ["fastapi 0.115.0", "httpx 0.27.0", "sniffio 1.3.1"]);
        let dependencies = |name: &str| -> Vec<String> {
            let package = lockfile.packages.iter().find(|p| p.name == name).unwrap();
            package.dependencies.iter().map(|d| d.name.clone()).collect()
        };
        assert_eq!(dependencies("httpx"), ["anyio"]);
        assert_eq!(dependencies("starlette"), ["anyio"]);
        assert_eq!(dependencies("anyio"), ["idna"]);
        assert_eq!(dependencies("fastapi"), ["starlette"]);
    }

    #[test]
    fn includes_are_relative_to_the_including_file() {
        assert_eq!(relative("requirements/dev.txt", "base.txt"), "requirements/base.txt");
        assert_eq!(relative("requirements/dev.txt", "../requirements.txt"), "requirements.txt");
        assert_eq!(relative("requirements.txt", "./requirements/a.txt"), "requirements/a.txt");
    }
}
