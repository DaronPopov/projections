//! `codegenConfig` in a `package.json`: what codegen generates for the package (its specs' directory, the Java
//! package of the Android spec classes) and the iOS classes it binds modules and components to by name, as the
//! current `ios.modules` / `ios.components` maps (`className`) and the earlier `modulesProvider` /
//! `componentProvider` maps write them.

use serde_json::{Value, json};
use std::collections::BTreeMap;

/// One package's `codegenConfig`.
#[derive(Clone, Debug, Default)]
pub struct Config {
    /// The package's directory: `""` at the project's root, else without a trailing `/`.
    pub directory: String,
    pub manifest: String,
    pub name: Option<String>,
    pub kind: Option<String>,
    /// Where its specs are, relative to the package; the whole package when absent.
    pub js_srcs_dir: Option<String>,
    pub java_package: Option<String>,
    /// iOS classes by the JS name of the module they implement or provide.
    pub ios_modules: BTreeMap<String, String>,
    /// iOS component view classes by component name.
    pub ios_components: BTreeMap<String, String>,
}

impl Config {
    /// The `codegenConfig` of the `package.json` at `manifest`, `None` when it declares none.
    pub fn read(manifest: &str, package: &Value) -> Option<Self> {
        let config = package.get("codegenConfig")?.as_object()?;
        let directory = manifest
            .strip_suffix("package.json")
            .unwrap_or_default()
            .trim_end_matches('/')
            .to_owned();
        let text = |value: Option<&Value>| value.and_then(Value::as_str).map(str::to_owned);
        let ios = config.get("ios");
        Some(Self {
            directory,
            manifest: manifest.to_owned(),
            name: text(config.get("name")),
            kind: text(config.get("type")),
            js_srcs_dir: text(config.get("jsSrcsDir")).map(|dir| dir.trim_start_matches("./").trim_end_matches('/').to_owned()),
            java_package: text(config.get("android").and_then(|android| android.get("javaPackageName"))),
            ios_modules: classes(ios, "modules", "modulesProvider"),
            ios_components: classes(ios, "components", "componentProvider"),
        })
    }

    /// The directory specs are read from, relative to the project.
    pub fn specs_directory(&self) -> String {
        match (&self.directory[..], self.js_srcs_dir.as_deref()) {
            (directory, None | Some("" | ".")) => directory.to_owned(),
            ("", Some(dir)) => dir.to_owned(),
            (directory, Some(dir)) => format!("{directory}/{dir}"),
        }
    }

    /// Whether codegen reads `path` as one of this package's specs: it is under the specs' directory.
    pub fn covers(&self, path: &str) -> bool {
        within(path, &self.specs_directory())
    }

    pub fn to_json(&self) -> Value {
        json!({
            "package": self.manifest,
            "name": self.name,
            "type": self.kind,
            "jsSrcsDir": self.js_srcs_dir,
            "javaPackageName": self.java_package,
        })
    }
}

/// The classes `ios.<current>.<name>.className` names, then those `ios.<earlier>.<name>` names.
fn classes(ios: Option<&Value>, current: &str, earlier: &str) -> BTreeMap<String, String> {
    let mut classes = BTreeMap::new();
    let Some(ios) = ios else { return classes };
    if let Some(map) = ios.get(earlier).and_then(Value::as_object) {
        for (name, class) in map {
            if let Some(class) = class.as_str() {
                classes.insert(name.clone(), class.to_owned());
            }
        }
    }
    if let Some(map) = ios.get(current).and_then(Value::as_object) {
        for (name, entry) in map {
            if let Some(class) = entry.get("className").and_then(Value::as_str) {
                classes.insert(name.clone(), class.to_owned());
            }
        }
    }
    classes
}

/// Whether `path` is `directory` or inside it (`""` is the project).
pub fn within(path: &str, directory: &str) -> bool {
    directory.is_empty() || path == directory || path.strip_prefix(directory).is_some_and(|rest| rest.starts_with('/'))
}

/// The configuration whose package holds `path`: the deepest package directory containing it.
pub fn owner<'a>(configs: &'a [Config], path: &str) -> Option<&'a Config> {
    configs
        .iter()
        .filter(|config| within(path, &config.directory))
        .max_by_key(|config| config.directory.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_current_and_earlier_ios_maps() {
        let package = json!({"codegenConfig": {
            "name": "RNSpec", "type": "all", "jsSrcsDir": "./src/",
            "android": {"javaPackageName": "com.example"},
            "ios": {
                "modulesProvider": {"Old": "OldProvider"},
                "modules": {"New": {"className": "NewModule"}},
                "componentProvider": {"Ring": "RingView"},
            },
        }});
        let config = Config::read("packages/kit/package.json", &package).unwrap();
        assert_eq!(config.directory, "packages/kit");
        assert_eq!(config.specs_directory(), "packages/kit/src");
        assert!(config.covers("packages/kit/src/NativeNew.ts"));
        assert!(!config.covers("packages/kit/srcs/NativeNew.ts"));
        assert_eq!(config.ios_modules["Old"], "OldProvider");
        assert_eq!(config.ios_modules["New"], "NewModule");
        assert_eq!(config.ios_components["Ring"], "RingView");
        assert!(Config::read("package.json", &json!({"name": "app"})).is_none());
    }
}
