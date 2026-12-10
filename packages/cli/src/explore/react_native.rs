//! `react-native-modules` detects every `package.json` and every file named like a codegen spec, so a candidate keeps
//! only what declares React Native native modules: a `package.json` with `codegenConfig`, or a spec that registers a
//! TurboModule or declares a component, read by the extractor's own reader.

use std::path::Path;

/// The extractor this filters for.
const EXTRACTOR: &str = "react-native-modules";

/// The files of `matched` that declare native modules, when `extractor` is `react-native-modules`; else `matched`
/// unchanged.
pub(super) fn sources<'a>(extractor: &str, root: &Path, matched: Vec<(&'a str, &'a String)>) -> Vec<(&'a str, &'a String)> {
    if extractor != EXTRACTOR {
        return matched;
    }
    let project = crate::project::directory(root);
    matched
        .into_iter()
        .filter(|(_, file)| !file.split('/').any(|segment| segment == "node_modules"))
        .filter(|(_, file)| super::tetragon::read(&project.join(file)).is_some_and(|text| declares(file, &text)))
        .collect()
}

/// Whether the file at `path` declares native modules, as `react-native-modules` reads it.
fn declares(path: &str, text: &str) -> bool {
    projections_extractor_catalog::declares_react_native_modules(path, text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_codegen_configurations_and_specs_are_kept() {
        assert!(declares(
            "package.json",
            "{\"name\": \"kit\", \"codegenConfig\": {\"name\": \"KitSpec\"}}"
        ));
        assert!(!declares("package.json", "{\"name\": \"web\"}"));
        assert!(declares(
            "src/NativeClipboard.ts",
            "export default TurboModuleRegistry.getEnforcing<Spec>('Clipboard');"
        ));
        assert!(declares(
            "src/RingNativeComponent.ts",
            "export default codegenNativeComponent<NativeProps>('Ring');"
        ));
        assert!(!declares("src/NativeBase.ts", "export const NativeBase = 1;"));
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("src")).unwrap();
        std::fs::write(root.path().join("package.json"), "{\"codegenConfig\": {\"name\": \"KitSpec\"}}").unwrap();
        std::fs::write(root.path().join("src/NativeTheme.ts"), "export const x = 1;").unwrap();
        let files = ["package.json".to_owned(), "src/NativeTheme.ts".to_owned()];
        let matched: Vec<(&str, &String)> = vec![("**/package.json", &files[0]), ("**/Native*.ts", &files[1])];
        assert_eq!(sources(EXTRACTOR, root.path(), matched.clone()), [("**/package.json", &files[0])]);
        assert_eq!(sources("workspace-dependencies", root.path(), matched.clone()), matched);
    }
}
