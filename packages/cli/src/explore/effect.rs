//! Effect candidates require a declared dependency, not simply a TypeScript project.

use serde_json::{Value, json};
use std::path::Path;

const EXTRACTOR: &str = "effect-di";
const EFFECT: &str = "effect";

/// Bytes of a `package.json` read at most: discovery reads every one in the repository, and a larger one is skipped.
const MAX_MANIFEST: u64 = 1024 * 1024;

pub(super) fn manifests<'a>(id: &str, root: &Path, matched: Vec<(&'a str, &'a String)>) -> Vec<(&'a str, &'a String)> {
    if id != EXTRACTOR {
        return matched;
    }
    let project = crate::project::directory(root);
    matched
        .into_iter()
        .filter(|(_, file)| {
            super::files::whole(&project, file, MAX_MANIFEST)
                .and_then(|text| serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')).ok())
                .is_some_and(|manifest| {
                    ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]
                        .iter()
                        .any(|section| manifest[section][EFFECT].is_string())
                })
        })
        .collect()
}

pub(super) fn prepare(
    definition: &mut Value,
    id: &str,
    root: &Path,
    files: &[String],
    matched: &[(&str, &String)],
    committed: &super::committed::Committed,
    adopted: Option<&Value>,
) -> Option<Vec<Value>> {
    if id != EXTRACTOR {
        return None;
    }
    let project = crate::project::directory(root);
    let directory = |file: &str| file.rsplit_once('/').map_or("", |(directory, _)| directory).to_owned();
    let configured = adopted.and_then(|item| item["inputs"]["tsconfig"].as_str());
    let selected = match (configured, matched) {
        (Some(file), _) => file.to_owned(),
        (None, [(_, manifest)]) => {
            let name = directory(manifest);
            if name.is_empty() {
                "tsconfig.json".into()
            } else {
                format!("{name}/tsconfig.json")
            }
        }
        (None, _) => {
            if files.iter().any(|file| file == "tsconfig.json") {
                "tsconfig.json".into()
            } else {
                return Some(vec![
                    json!({"kind":"configuration", "message":"several packages declare Effect: set inputs.tsconfig to the application to read"}),
                ]);
            }
        }
    };
    let start = directory(&selected);
    let mut needs: Vec<Value> = super::typescript::installed(&project, &start, committed).into_iter().collect();
    if super::typescript::package(&project, &start, EFFECT).is_none() {
        needs.push(json!({"kind":"install", "message": format!(
            "the project's Effect declarations are not installed: run {}",
            super::typescript::install_command(&project, &start)
        )}));
    }
    if files.contains(&selected) {
        definition["inputs"] = json!({"tsconfig": selected});
    } else if !start.is_empty() || configured.is_some() {
        needs.push(json!({"kind":"configuration", "message":"set inputs.tsconfig to the application's TypeScript configuration"}));
    }
    Some(needs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_a_direct_effect_dependency_in_a_workspace_manifest() {
        let tmp = tempfile::tempdir().unwrap();
        let plain = "package.json".to_owned();
        let app = "app/package.json".to_owned();
        let config = "app/tsconfig.json".to_owned();
        let text = r#"{"dependencies":{"rxjs":"7"}}"#;
        std::fs::write(tmp.path().join(&plain), text).unwrap();
        std::fs::create_dir(tmp.path().join("app")).unwrap();
        std::fs::write(tmp.path().join(&app), r#"{"dependencies":{"effect":"^3"}}"#).unwrap();
        std::fs::write(tmp.path().join(&config), "{}").unwrap();
        let matched = manifests(EXTRACTOR, tmp.path(), vec![("package.json", &plain), ("**/package.json", &app)]);
        assert_eq!(matched, vec![("**/package.json", &app)]);
        let mut definition = json!({"id":EXTRACTOR,"extractor":EXTRACTOR,"renderer":"dependency-injection"});
        let needs = prepare(
            &mut definition,
            EXTRACTOR,
            tmp.path(),
            &[plain.clone(), app.clone(), config],
            &matched,
            &super::super::committed::Committed::working_tree(tmp.path()),
            None,
        )
        .unwrap();
        assert_eq!(definition["inputs"]["tsconfig"], "app/tsconfig.json");
        assert!(
            needs
                .iter()
                .any(|need| need["message"].as_str().unwrap().contains("Effect declarations"))
        );
    }

    #[test]
    fn reads_no_manifest_that_is_linked_or_oversized() {
        let outside = tempfile::tempdir().unwrap();
        let declares = r#"{"dependencies":{"effect":"^3"}}"#;
        std::fs::write(outside.path().join("package.json"), declares).unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let (limit, large) = ("limit/package.json".to_owned(), "large/package.json".to_owned());
        let padding = " ".repeat(usize::try_from(MAX_MANIFEST).unwrap() - declares.len());
        for (file, extra) in [(&limit, ""), (&large, " ")] {
            std::fs::create_dir(tmp.path().join(file).parent().unwrap()).unwrap();
            std::fs::write(tmp.path().join(file), format!("{declares}{padding}{extra}")).unwrap();
        }
        // A manifest of exactly the limit is read; one byte more is skipped.
        assert_eq!(
            manifests(EXTRACTOR, tmp.path(), vec![("**/package.json", &limit)]),
            vec![("**/package.json", &limit)]
        );
        let mut matched = vec![("**/package.json", &large)];
        #[cfg(unix)]
        let (linked, through) = ("linked/package.json".to_owned(), "through/package.json".to_owned());
        #[cfg(unix)]
        {
            std::fs::create_dir(tmp.path().join("linked")).unwrap();
            std::os::unix::fs::symlink(outside.path().join("package.json"), tmp.path().join(&linked)).unwrap();
            std::os::unix::fs::symlink(outside.path(), tmp.path().join("through")).unwrap();
            matched.extend([("**/package.json", &linked), ("**/package.json", &through)]);
        }
        assert_eq!(manifests(EXTRACTOR, tmp.path(), matched), vec![]);
    }
}
