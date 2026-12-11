//! A package's public entry points as `typescript-public-api` reads them from `package.json` (`exports`, else
//! `types` or `typings`), and the source file each comes from: committed under its own name or beside it (`index.js`
//! from `index.ts`), built from it under a tsconfig's layout, or, for build output that isn't committed and that no
//! tsconfig maps, the same path under `src/`.

use projections_extractor_catalog::candidacy::typescript_public_api as manifest;
use std::collections::BTreeSet;

use super::tsconfig::{join, with_source_extensions};

// The extractor's own rules for what a manifest exposes, which explore calls rather than restates.
pub(super) use manifest::patterns::{declaration, expand, pattern_matches};
pub(super) use manifest::{Ordered, code_target, label, labels};

/// One public subpath under some environment conditions (none for its default), and the project-relative files
/// they name.
#[derive(Clone, Debug)]
pub(super) struct Export {
    pub subpath: String,
    pub conditions: Vec<String>,
    pub targets: Vec<String>,
}

impl Export {
    /// A pattern subpath (`./features/*`), which no one file stands for.
    pub(super) fn wildcard(&self) -> bool {
        self.subpath.contains('*') || self.targets.iter().any(|target| target.contains('*'))
    }

    /// The subpath as the extractor labels it, with its environment conditions: `./query (react-server)`.
    pub(super) fn label(&self) -> String {
        label(&self.subpath, &self.conditions)
    }
}

/// Subdirectories of build output that hold one flavor of it (`dist/types`, `dist/esm`).
const FLAVORS: [&str; 5] = ["types", "esm", "cjs", "es", "mjs"];

/// The public subpaths of the package whose manifest is `text` in project-relative `directory`, each with its
/// code targets (project-relative) under each set of environment conditions, as [`manifest::exports`] reads them;
/// subpaths that export only data or styles (`./package.json`), or only targets outside the project, have none and are
/// left out, which the second value says.
pub(super) fn exports(text: &[u8], directory: &str) -> (Vec<Export>, bool) {
    let mut skipped = false;
    let mut exports = Vec::new();
    for declared in manifest::exports(text) {
        let found: Vec<Export> = declared
            .branches
            .into_iter()
            .map(|branch| Export {
                subpath: declared.subpath.clone(),
                conditions: branch.conditions,
                targets: branch
                    .targets
                    .iter()
                    .filter_map(|target| join(directory, target))
                    .collect::<BTreeSet<String>>()
                    .into_iter()
                    .collect(),
            })
            .filter(|export| !export.targets.is_empty())
            .collect();
        skipped |= found.is_empty();
        exports.extend(found);
    }
    (exports, skipped)
}

/// The files the extractor tries for a target by itself: the target, its same-stem TypeScript source, and its
/// declarations. Any other source must be named in `inputs.entrypoints`.
pub(super) fn discoverable(target: &str) -> Vec<String> {
    let swap = |pairs: &[(&str, &str)]| {
        pairs
            .iter()
            .find_map(|(from, to)| target.strip_suffix(from).map(|stem| format!("{stem}{to}")))
            .unwrap_or_else(|| target.to_owned())
    };
    vec![
        target.to_owned(),
        swap(&[(".mjs", ".mts"), (".cjs", ".cts"), (".jsx", ".ts"), (".js", ".ts")]),
        swap(&[(".mjs", ".d.mts"), (".cjs", ".d.cts"), (".js", ".d.ts")]),
    ]
}

/// The committed files `target` may name, in the order the extractor tries them: itself, its same-stem source (the
/// output's own flavor first) or declarations, or, without an extension, a module's.
pub(super) fn committed(files: &BTreeSet<&str>, target: &str) -> Vec<String> {
    let name = target.rsplit('/').next().unwrap_or(target);
    let mut candidates = vec![target.to_owned()];
    candidates.extend(with_source_extensions(target));
    for (output, declaration) in [(".mjs", ".d.mts"), (".cjs", ".d.cts"), (".js", ".d.ts")] {
        if let Some(stem) = target.strip_suffix(output) {
            candidates.push(format!("{stem}{declaration}"));
        }
    }
    if !name.contains('.') {
        candidates.extend(with_source_extensions(&format!("{target}/index.ts")));
        candidates.extend(
            [".d.ts", ".d.mts", ".d.cts"]
                .iter()
                .flat_map(|extension| [format!("{target}{extension}"), format!("{target}/index{extension}")]),
        );
    }
    let mut seen = BTreeSet::new();
    candidates
        .into_iter()
        .filter(|candidate| files.contains(candidate.as_str()) && seen.insert(candidate.clone()))
        .collect()
}

/// For build output that isn't committed (`dist/types/index.d.ts`), the source at the same path under `src/`
/// (`src/index.ts`), when there is one: what a proposal names as the entry point, for the person adopting it to check.
pub(super) fn conventional(files: &BTreeSet<&str>, directory: &str, target: &str) -> Option<String> {
    let relative = if directory.is_empty() {
        target
    } else {
        target.strip_prefix(&format!("{directory}/"))?
    };
    let (first, rest) = relative.split_once('/')?;
    if !manifest::rules().build_directories.iter().any(|build| build == first) {
        return None;
    }
    let unflavored = rest
        .split_once('/')
        .filter(|(flavor, _)| FLAVORS.contains(flavor))
        .map(|(_, rest)| rest);
    [Some(rest), unflavored]
        .into_iter()
        .flatten()
        .flat_map(|rest| with_source_extensions(&join(directory, &format!("src/{rest}")).unwrap_or_default()))
        .find(|candidate| files.contains(candidate.as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn exports_skip_data_and_styles_and_prefer_types() {
        let manifest = json!({"exports": {
            ".": {"types": "./dist/index.d.mts", "import": "./dist/index.mjs"},
            "./package.json": "./package.json",
            "./styles.css": "./dist/styles.css",
            "./features/*": "./src/features/*.ts",
        }});
        let (exports_found, skipped) = exports(manifest.to_string().as_bytes(), "packages/a");
        assert!(skipped);
        let found: Vec<(String, Vec<String>)> = exports_found.into_iter().map(|export| (export.subpath, export.targets)).collect();
        assert_eq!(
            found,
            [
                (".".to_owned(), vec!["packages/a/dist/index.d.mts".to_owned()]),
                ("./features/*".to_owned(), vec!["packages/a/src/features/*.ts".to_owned()]),
            ]
        );
        assert_eq!(exports(br#"{"types": "./index.d.ts"}"#, "").0[0].targets, ["index.d.ts"]);
        // A target outside the project is no entry point, so a subpath of only such targets is left out.
        let (outside, skipped) = exports(br#"{"exports": {".": "./index.js", "./up": "../../elsewhere.js"}}"#, "a");
        assert!(skipped);
        assert_eq!(
            outside.into_iter().map(|export| export.targets).collect::<Vec<_>>(),
            [["a/index.js"]]
        );
        assert_eq!(discoverable("a/index.mjs"), ["a/index.mjs", "a/index.mts", "a/index.d.mts"]);
    }

    #[test]
    fn output_names_find_committed_and_conventional_sources() {
        let files: BTreeSet<&str> = [
            "a/src/index.ts",
            "a/src/client.ts",
            "b/index.ts",
            "c/index.js",
            "c/index.d.ts",
            "d/x.ts",
        ]
        .into_iter()
        .collect();
        assert_eq!(committed(&files, "c/index.js"), ["c/index.js", "c/index.d.ts"]);
        assert_eq!(committed(&files, "b/index.js"), ["b/index.ts"]);
        assert!(committed(&files, "a/dist/index.d.ts").is_empty());
        assert_eq!(conventional(&files, "a", "a/dist/index.d.mts").as_deref(), Some("a/src/index.ts"));
        assert_eq!(
            conventional(&files, "a", "a/dist/types/client.d.ts").as_deref(),
            Some("a/src/client.ts")
        );
        assert_eq!(conventional(&files, "a", "a/types/index.d.ts"), None);
    }
}
