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

fn strings(values: &[&str]) -> Vec<String> {
    values.iter().map(|value| (*value).to_owned()).collect()
}

#[test]
fn a_library_is_its_modules_and_components_with_each_platform_implementation() {
    let base = extract("device-toolkit/v1");
    let head = extract("device-toolkit/v2");
    golden(&fixtures().join("device-toolkit/v1.expected.json"), &base);
    golden(&fixtures().join("device-toolkit/v2.expected.json"), &head);
    // The api renderer's React Native scenario is this extraction pair.
    let scenario = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../renderers/api/fixtures");
    golden(&scenario.join("react-native-before.json"), &base);
    golden(&scenario.join("react-native-after.json"), &head);

    assert_eq!(base["schema"], "api/v0");
    assert_eq!(base["presence"], "present");
    assert_eq!(base["metadata"]["codegen"][0]["name"], "RNDeviceToolkitSpec");
    assert_eq!(base["metadata"]["codegen"][0]["javaPackageName"], "com.devicetoolkit");

    // A TurboModule: its spec's name and file, and on each platform the class that conforms to or extends the code
    // codegen generates from it, with the Android package that registers it.
    let clipboard = entity(&base, "module:Clipboard");
    assert_eq!(clipboard["kind"], "module");
    assert_eq!(clipboard["data"]["signature"], "TurboModule spec NativeClipboard");
    assert_eq!(clipboard["data"]["spec"], "src/NativeClipboard.ts");
    assert_eq!(
        attributes(&base, "module:Clipboard"),
        strings(&[
            "ios: RNDTClipboard (Objective-C++)",
            "android: ClipboardModule (Kotlin) via DeviceToolkitPackage"
        ])
    );
    assert_eq!(
        entity(&base, "module:Clipboard.setString")["data"]["signature"],
        "setString(content: string): void"
    );
    // Events are emitted through the generated emitOn… methods.
    assert_eq!(entity(&base, "module:Clipboard.onClipboardChanged")["kind"], "event");
    assert_eq!(
        attributes(&base, "module:Clipboard.onClipboardChanged"),
        strings(&["ios: emitted", "android: emitted"])
    );
    // getConstants is implemented by the names each generated base asks for (constantsToExport, getTypedExportedConstants).
    assert_eq!(
        attributes(&base, "module:Haptics.getConstants"),
        strings(&["ios: implemented", "android: implemented"])
    );

    // The spec gained a method Android doesn't implement.
    assert_eq!(
        entity(&head, "module:Clipboard.getImage")["data"]["signature"],
        "getImage(): Promise<string | null>"
    );
    assert_eq!(
        attributes(&head, "module:Clipboard.getImage"),
        strings(&["ios: implemented", "android: missing"])
    );

    // A module removed on iOS only.
    assert_eq!(
        attributes(&head, "module:Haptics"),
        strings(&["ios: missing", "android: HapticsModule (Java) via DeviceToolkitPackage"])
    );
    assert_eq!(
        attributes(&head, "module:Haptics.impact"),
        strings(&["ios: missing", "android: implemented"])
    );

    // A legacy bridge module, then migrated to a TurboModule: same entity, a new signature and members.
    assert_eq!(entity(&base, "module:ShareSheet")["data"]["signature"], "legacy bridge module");
    assert_eq!(entity(&base, "module:ShareSheet")["data"]["binding"], "legacy");
    assert_eq!(
        attributes(&base, "module:ShareSheet.share"),
        strings(&[
            "ios: share:title:resolve:reject:",
            "android: share(url: String, title: String?, promise: Promise)"
        ])
    );
    assert_eq!(
        entity(&head, "module:ShareSheet")["data"]["signature"],
        "TurboModule spec NativeShareSheet"
    );
    assert_eq!(
        attributes(&head, "module:ShareSheet.share"),
        strings(&["ios: implemented", "android: implemented"])
    );

    // A legacy module written in Swift is located at its Swift class, through RCT_EXTERN_MODULE.
    assert_eq!(attributes(&base, "module:Brightness")[0], "ios: Brightness (Swift)");
    assert_eq!(
        entity(&base, "module:Brightness")["data"]["implementations"][0]["path"],
        "ios/Brightness.swift"
    );

    // A Fabric component: props each platform reads or sets, events, commands.
    let ring = entity(&base, "component:ProgressRing");
    assert_eq!(ring["data"]["signature"], "Fabric component spec ProgressRingNativeComponent");
    assert_eq!(entity(&base, "component:ProgressRing.reset")["data"]["signature"], "reset(): void");
    assert_eq!(
        attributes(&base, "component:ProgressRing.trackColor"),
        strings(&["ios: implemented", "android: implemented"])
    );
    assert_eq!(entity(&base, "component:ProgressRing.onComplete")["kind"], "event");
    // A prop added to the spec that Android sets and iOS never reads.
    assert_eq!(
        attributes(&head, "component:ProgressRing.thickness"),
        strings(&["ios: missing", "android: implemented"])
    );

    // A pure C++ TurboModule: its methods are its C++ class's, and iOS provides it.
    assert_eq!(
        attributes(&head, "module:TextMetrics"),
        strings(&[
            "ios: RNDTTextMetricsProvider (Objective-C++), C++ module provider",
            "cpp: NativeTextMetrics (C++)"
        ])
    );
    assert_eq!(attributes(&head, "module:TextMetrics.lineCount"), strings(&["cpp: implemented"]));

    // Members are contained by their module, so the api renderer nests them.
    assert!(
        head["relationships"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["kind"] == "contains" && r["from"] == "module:Clipboard" && r["to"] == "module:Clipboard.getImage")
    );
    // Code that moves isn't a change: lines are evidence, not data.
    assert!(entity(&head, "module:Clipboard.getImage")["data"].get("line").is_none());
}

#[test]
fn a_spec_bound_only_through_the_bridge_and_an_unregistered_module_say_so() {
    let scratch = tempfile::tempdir().unwrap();
    let root = scratch.path().to_path_buf();
    let write = |path: &str, text: &str| {
        let path = root.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    };
    write(
        "src/NativeVault.ts",
        "export interface Spec extends TurboModule {\n  read(key: string): string;\n}\nexport default TurboModuleRegistry.getEnforcing<Spec>('Vault');\n",
    );
    write(
        "ios/Vault.m",
        "@implementation RCTVault\nRCT_EXPORT_MODULE()\nRCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(read:(NSString *)key)\n{\n  return @\"\";\n}\n@end\n",
    );
    write(
        "android/VaultModule.kt",
        "class VaultModule(context: ReactApplicationContext) : NativeVaultSpec(context) {\n  override fun getName() = \"Safe\"\n  override fun read(key: String): String = \"\"\n}\n",
    );
    let mut files = Vec::new();
    walk(&root, &root, &mut files);
    files.sort();
    let definition = json!({"id": "native", "extractor": "react-native-modules", "inputs": {}});
    let context = Process::new(&root).context(&root, definition).with_files(files);
    let extraction = projections_engine::normalize(&context.finish(collect(&context).unwrap()).unwrap(), "").unwrap();
    assert_eq!(
        attributes(&extraction, "module:Vault"),
        strings(&[
            "ios: RCTVault (Objective-C), bridge module without the spec",
            "android: VaultModule (Kotlin), registered as \"Safe\", not registered by a package",
        ])
    );
    assert_eq!(
        attributes(&extraction, "module:Vault.read"),
        strings(&["ios: implemented", "android: implemented"])
    );
}

#[test]
fn a_revision_without_native_modules_is_absent_and_names_what_it_looked_for() {
    let extraction = extract_with("device-toolkit/v1", json!({"paths": ["example"]})).unwrap();
    assert_eq!(extraction["presence"], "absent");
    assert_eq!(extraction["missingInputs"], json!(["example"]));
    assert!(extract_with("device-toolkit/v1", json!({"paths": []})).is_err());
}
