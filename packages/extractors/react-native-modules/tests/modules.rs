//! A React Native library, `device-toolkit`, at two revisions.
//!
//! `v1` has two TurboModules (`Clipboard`, `Haptics`), a Fabric component (`ProgressRing`) and two legacy bridge
//! modules (`ShareSheet`, and `Brightness` in Swift), each implemented in Objective-C or Objective-C++ and in Kotlin
//! or Java. `v2` adds a method to `Clipboard`'s spec that only iOS implements, drops `Haptics` on iOS, migrates
//! `ShareSheet` to a TurboModule on both platforms, adds a prop to `ProgressRing` that only Android sets, and adds a
//! pure C++ TurboModule (`TextMetrics`) with an iOS provider. Their extractions are goldens
//! (`PROJECTIONS_UPDATE_GOLDEN=1` rewrites them) and the api renderer's React Native scenario.

use projections_extractor_react_native_modules::collect;
use projections_extractor_sdk::testing::{Process, golden};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

fn walk(root: &Path, directory: &Path, files: &mut Vec<String>) {
    for entry in std::fs::read_dir(directory).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            walk(root, &path, files);
        } else {
            files.push(path.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/"));
        }
    }
}

fn extract_with(directory: &str, inputs: Value) -> anyhow::Result<Value> {
    let root = fixtures().join(directory);
    let mut files = Vec::new();
    walk(&root, &root, &mut files);
    files.sort();
    let definition = json!({"id": "native", "extractor": "react-native-modules", "inputs": inputs});
    let context = Process::new(&root).context(&root, definition).with_files(files);
    let extraction = context.finish(collect(&context)?)?;
    Ok(projections_engine::normalize(&extraction, "").unwrap())
}

fn extract(directory: &str) -> Value {
    extract_with(directory, json!({})).unwrap()
}

fn entity<'a>(extraction: &'a Value, id: &str) -> &'a Value {
    extraction["entities"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["id"] == id)
        .unwrap_or_else(|| panic!("no entity {id}"))
}

/// An entity's attributes as `name: value` pairs.
fn attributes(extraction: &Value, id: &str) -> Vec<String> {
    entity(extraction, id)["data"]["attributes"]
        .as_array()
        .map(|attributes| {
            attributes
                .iter()
                .map(|a| format!("{}: {}", a["name"].as_str().unwrap(), a["value"].as_str().unwrap()))
                .collect()
        })
        .unwrap_or_default()
}

#[test]
fn print() {
    let base = extract("device-toolkit/v1");
    let head = extract("device-toolkit/v2");
    std::fs::write("/tmp/rn-v1.json", serde_json::to_string_pretty(&base).unwrap()).unwrap();
    std::fs::write("/tmp/rn-v2.json", serde_json::to_string_pretty(&head).unwrap()).unwrap();
    let _ = (attributes(&base, "module:Clipboard"), golden as fn(&Path, &Value));
}
