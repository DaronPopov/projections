//! React Native native modules: each TurboModule and Fabric component a repository's codegen specs declare, linked
//! to the classes that implement it on iOS, Android and in C++, and the legacy bridge modules and view managers no
//! spec declares. It follows what binds the languages together, codegen, statically: no Node, Metro, Gradle, Xcode,
//! CocoaPods or codegen run.
//!
//! A spec (`Native*.ts` for a module, `*NativeComponent.ts` for a component) generates a protocol, abstract class or
//! C++ base per platform, named after the spec file; a class implements the spec by conforming to it. Each module or
//! component is one `api/v0` entity whose attributes say which class implements it on each platform, and each of
//! its methods, events, props and commands an entity whose attributes say whether each platform implements it.

mod android;
mod bind;
mod build;
mod codegen;
mod cpp;
mod ios;
mod legacy;
mod lex;
mod members;
mod spec;

use anyhow::{Result, ensure};
use projections_extractor_sdk::{Context, Descriptor, Trust, strings};
use serde_json::{Value, json};

pub const ID: &str = "react-native-modules";

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: "React Native native modules",
        description: "The TurboModules and Fabric components a React Native repository's codegen specs declare, with the iOS, Android and C++ classes that implement each method, event, prop and command, and the legacy bridge modules and view managers",
        schema: "api/v0",
        renderer: "api",
        trust: Trust::None,
        access: projections_extractor_sdk::Access::Files,
        determinism: projections_extractor_sdk::Determinism::Pure,
        inputs: json!({
            "paths": "Directories to read specs and native sources from; otherwise the whole project, without node_modules, Pods, build outputs and generated code",
        }),
        template_inputs: None,
        template_execution: None,
        detects: &[
            "**/package.json",
            "**/Native*.ts",
            "**/Native*.js",
            "**/*NativeComponent.ts",
            "**/*NativeComponent.js",
        ],
    }
}

pub fn requires_trust(_inputs: &Value) -> bool {
    false
}

/// The files whose changes may change what it shows, given `inputs`: its default relevance hints, globs relative to the
/// project ([`projections_extractor_sdk::relevance`]). Soft: they never limit what it reads.
pub fn relevance(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::*;

    named_or(inputs, &["paths"], under(".", &RELEVANT))
}

/// What may change what it shows: manifests, specs and native sources.
const RELEVANT: [&str; 13] = [
    "**/package.json",
    "**/Native*",
    "**/*NativeComponent*",
    "**/*.h",
    "**/*.m",
    "**/*.mm",
    "**/*.swift",
    "**/*.kt",
    "**/*.java",
    "**/*.hpp",
    "**/*.cpp",
    "**/*.cc",
    "**/*.podspec",
];

const LIMITATIONS: [&str; 6] = [
    "Read statically from the repository's own files: specs, package.json codegenConfig and native sources. Native modules installed in node_modules (autolinked dependencies) aren't read; vendored ones are.",
    "A platform implements a method, command or prop when its class declares one by that name (an Objective-C selector's first part, a Kotlin or Java function, a C++ method taking jsi::Runtime&); parameter and return types aren't checked against the spec.",
    "An iOS Fabric view reads a prop when its sources access it on a props value (newViewProps.progress); an Android view manager sets it with set<Prop> or @ReactProp. A component event counts as emitted on iOS when its sources call on<Event>( and on Android when any source names \"top<Event>\" or \"on<Event>\", so one component's event can count for another's.",
    "A pure C++ TurboModule's methods are checked in its C++ class; the iOS class codegenConfig.ios.modules or modulesProvider names (or one that makes it in getTurboModule:) is shown as its provider. Its Android registration in OnLoad.cpp isn't read.",
    "Expo Modules (ModuleDefinition), Nitro Modules and JSI host objects installed by hand are other binders, and aren't read.",
    "Legacy modules are those registered with RCT_EXPORT_MODULE or RCT_EXTERN_MODULE on iOS and extending ReactContextBaseJavaModule on Android that no spec binds; their methods are those exported with RCT_EXPORT_METHOD (and its kin) and @ReactMethod. Android registration is a ReactPackage, BaseReactPackage or TurboReactPackage that constructs or names the class.",
];

/// Directories whose files aren't the project's own source: installed dependencies, build outputs and code generated
/// from the specs (codegen's output would otherwise read as legacy modules).
const IGNORED: [&str; 10] = [
    "node_modules",
    "Pods",
    "build",
    ".gradle",
    "DerivedData",
    "generated",
    "__tests__",
    "__mocks__",
    ".cxx",
    ".git",
];

/// Directories a package's built JavaScript goes to, whose copies of specs aren't specs when no `jsSrcsDir` says
/// where they are.
const BUILT_JS: [&str; 3] = ["lib", "dist", "build"];

/// The anchors of its subject when its inputs don't name one: spec files, and the native sources legacy modules are
/// declared in.
const ANCHORS: [&str; 6] = ["**/Native*", "**/*NativeComponent*", "**/*.mm", "**/*.m", "**/*.kt", "**/*.java"];

fn ignored(path: &str) -> bool {
    path.split('/').rev().skip(1).any(|segment| IGNORED.contains(&segment))
}

/// Whether `path` is a spec codegen reads: one the `codegenConfig` of its package covers, or with no configuration
/// anywhere, any spec outside built JavaScript.
fn reads_spec(configs: &[codegen::Config], path: &str) -> bool {
    if spec::spec_name(path).is_none() {
        return false;
    }
    match codegen::owner(configs, path) {
        Some(config) => config.covers(path),
        None => !path.split('/').rev().skip(1).any(|segment| BUILT_JS.contains(&segment)),
    }
}

pub fn collect(cx: &Context) -> Result<Value> {
    let (files, definition) = (cx.files()?, cx.definition());
    let selected = match definition["inputs"].get("paths") {
        None => None,
        Some(Value::String(path)) => Some(vec![path.clone()]),
        Some(value) => Some(strings(value, "inputs.paths")?),
    };
    ensure!(
        selected.as_ref().is_none_or(|paths| !paths.is_empty()),
        "inputs.paths must name at least one directory"
    );
    let chosen = |file: &str| {
        !ignored(file)
            && selected.as_ref().is_none_or(|paths| {
                paths
                    .iter()
                    .any(|path| codegen::within(file, path.trim_start_matches("./").trim_end_matches('/')))
            })
    };
    let mut configs = Vec::new();
    for path in files
        .iter()
        .filter(|file| chosen(file) && (*file == "package.json" || file.ends_with("/package.json")))
    {
        let Ok(manifest) = cx.read_json(path) else {
            cx.diagnose(&format!("{path} isn't JSON; its codegenConfig wasn't read"));
            continue;
        };
        configs.extend(codegen::Config::read(path, &manifest));
    }
    let mut sources = bind::Sources {
        configs,
        modules: Vec::new(),
        components: Vec::new(),
        ios: ios::Ios::default(),
        android: android::Android::default(),
        cpp: cpp::Cpp::default(),
    };
    let mut binding = Vec::new();
    for path in files.iter().filter(|file| chosen(file)) {
        let is_spec = reads_spec(&sources.configs, path);
        let (is_ios, is_android, is_cpp) = (ios::source(path), android::source(path), cpp::source(path));
        if !(is_spec || is_ios || is_android || is_cpp) {
            continue;
        }
        let source = cx.read_source(path)?;
        if is_spec {
            let file = spec::read(path, &source);
            if !file.modules.is_empty() || !file.components.is_empty() {
                binding.push(path.clone());
            }
            sources.modules.extend(file.modules);
            sources.components.extend(file.components);
        }
        if is_ios {
            sources.ios.read(path, &source);
        }
        if is_android {
            sources.android.read(path, &source);
        }
        if is_cpp {
            sources.cpp.read(path, &source);
        }
    }
    sources.cpp.finish();
    let (entities, relationships, duplicates) = build::extraction(&sources);
    for entity in &entities {
        for evidence in entity["evidence"].as_array().into_iter().flatten() {
            if let Some(source) = evidence["source"].as_str() {
                binding.push(source.to_owned());
            }
        }
    }
    binding.sort();
    binding.dedup();
    // A revision without native modules (before the library had any) has nothing to show.
    match &selected {
        None => {
            cx.subject_matches_any(&ANCHORS, &binding)?;
        }
        Some(paths) => {
            for path in paths {
                cx.subject_exists(path)?;
            }
        }
    }
    for duplicate in &duplicates {
        cx.diagnose(&format!("{duplicate} is declared more than once; later declarations are numbered"));
    }
    let present = |yes: bool| if yes { "present" } else { "absent" };
    Ok(json!({
        "protocolVersion": 0,
        "schema": "api/v0",
        "entities": entities,
        "relationships": relationships,
        "metadata": {
            "framework": "react-native",
            "authority": "React Native codegen specs and the native classes that bind to them, read statically by Projections",
            "codegen": sources.configs.iter().map(codegen::Config::to_json).collect::<Vec<_>>(),
            "platforms": {
                "ios": present(sources.ios.present),
                "android": present(sources.android.present),
                "cpp": present(!sources.cpp.classes.is_empty()),
            },
            "limitations": LIMITATIONS,
        },
    }))
}

/// Whether the file at `path` with `source` declares React Native native modules as this extractor reads them: a
/// `package.json` with `codegenConfig`, or a spec file registering a TurboModule or declaring a component. Explore
/// proposes it only where some file does.
pub fn declares_native_modules(path: &str, source: &str) -> bool {
    if path == "package.json" || path.ends_with("/package.json") {
        return serde_json::from_str::<Value>(source).is_ok_and(|manifest| manifest.get("codegenConfig").is_some());
    }
    spec::spec_name(path).is_some() && spec::declares(source)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignored_directories_and_built_specs() {
        assert!(ignored("node_modules/react-native/Libraries/NativeFoo.js"));
        assert!(ignored("android/build/generated/source/codegen/java/NativeFooSpec.java"));
        assert!(!ignored("android/src/main/java/com/example/FooModule.kt"));
        assert!(reads_spec(&[], "src/NativeFoo.ts"));
        assert!(!reads_spec(&[], "lib/module/NativeFoo.js"));
        assert!(declares_native_modules("package.json", "{\"codegenConfig\": {\"name\": \"Spec\"}}"));
        assert!(!declares_native_modules("package.json", "{\"name\": \"app\"}"));
        assert!(declares_native_modules(
            "src/NativeFoo.ts",
            "export default TurboModuleRegistry.get<Spec>('Foo');"
        ));
        assert!(!declares_native_modules("src/NativeFoo.ts", "export const x = 1;"));
    }
}
