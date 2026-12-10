//! The `api/v0` extraction: each native module and component a spec declares, linked to the classes that implement
//! it on each platform, then the legacy modules and view managers no spec declares. A module or component is one
//! entity, its methods, events, props and commands entities it contains, and what each platform implements its
//! attributes, so a comparison shows `implemented` turn `missing` beside the signature.

use crate::android::{self, Android};
use crate::codegen::{self, Config};
use crate::cpp::{self, Cpp};
use crate::ios::{self, Ios};
use crate::spec::{ComponentSpec, Member, ModuleSpec, Only, Role};
use projections_extractor_sdk::relationship;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

/// Everything read from the project.
pub struct Sources {
    pub configs: Vec<Config>,
    pub modules: Vec<ModuleSpec>,
    pub components: Vec<ComponentSpec>,
    pub ios: Ios,
    pub android: Android,
    pub cpp: Cpp,
}

/// Each platform, in the order attributes list them.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Platform {
    Ios,
    Android,
    Cpp,
}

impl Platform {
    fn name(self) -> &'static str {
        match self {
            Platform::Ios => "ios",
            Platform::Android => "android",
            Platform::Cpp => "cpp",
        }
    }
}

/// How a class is bound to what it implements.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Via {
    /// The code codegen generates from the spec: its protocol, abstract class, C++ base or component interface.
    Spec,
    /// The spec's name, registered with the bridge's macros or base classes and not the generated code: the legacy
    /// interop layer runs it, unchecked against the spec.
    Bridge,
    /// It makes a pure C++ module for iOS (`ios.modules` / `modulesProvider`), and implements none of its methods.
    Provider,
}

/// One platform's implementation of a module or component.
struct Binding<'a> {
    platform: Platform,
    class: String,
    language: &'static str,
    path: String,
    line: usize,
    via: Via,
    /// The name the class registers under, when it registers one other than the spec's.
    registered_as: Option<String>,
    /// The Android packages that register it; `None` on other platforms.
    packages: Option<Vec<String>>,
    source: Source<'a>,
}

#[derive(Clone, Copy)]
enum Source<'a> {
    Ios(&'a ios::Class),
    Android(&'a android::Class),
    Cpp(&'a cpp::Class),
}

impl Binding<'_> {
    /// The attribute value naming it: `ClipboardModule (Kotlin) via DeviceToolkitPackage`.
    fn describe(&self) -> String {
        let mut text = format!("{} ({})", self.class, self.language);
        match self.via {
            Via::Spec => {}
            Via::Bridge => text.push_str(", bridge module without the spec"),
            Via::Provider => text.push_str(", C++ module provider"),
        }
        if let Some(name) = &self.registered_as {
            text.push_str(&format!(", registered as \"{name}\""));
        }
        match self.packages.as_deref() {
            Some([]) => text.push_str(", not registered by a package"),
            Some(packages) => text.push_str(&format!(" via {}", packages.join(", "))),
            None => {}
        }
        text
    }

    fn to_json(&self) -> Value {
        json!({"platform": self.platform.name(), "class": self.class, "language": self.language, "path": self.path})
    }

    fn evidence(&self) -> Value {
        json!({"kind": self.platform.name(), "source": self.path, "location": {"line": self.line}})
    }
}

const MISSING: &str = "missing";
const IMPLEMENTED: &str = "implemented";
const EMITTED: &str = "emitted";
const NOT_EMITTED: &str = "never emitted";

fn ios_binding<'a>(class: &'a ios::Class, swift: &Ios, via: Via, expected: &str) -> Binding<'a> {
    // A Swift class an `RCT_EXTERN_MODULE` exposes is located at its Swift declaration.
    let (path, line) = match swift.swift.get(&class.name).filter(|_| class.external) {
        Some(swift) => (swift.path.clone(), swift.line),
        None => (class.path.clone(), class.line),
    };
    Binding {
        platform: Platform::Ios,
        class: class.name.clone(),
        language: class.language,
        path,
        line,
        via,
        registered_as: class.module_name.clone().filter(|name| via != Via::Provider && name != expected),
        packages: None,
        source: Source::Ios(class),
    }
}

fn android_binding<'a>(android: &Android, class: &'a android::Class, via: Via, expected: Option<&str>) -> Binding<'a> {
    let registered = android.module_name(class);
    Binding {
        platform: Platform::Android,
        class: class.name.clone(),
        language: class.language,
        path: class.path.clone(),
        line: class.line,
        via,
        registered_as: registered.filter(|name| expected.is_some_and(|expected| name != expected)),
        packages: Some(android.registrations(&class.name).into_iter().map(str::to_owned).collect()),
        source: Source::Android(class),
    }
}

/// Builds entities and relationships, tracking the IDs already given so duplicates are numbered.
#[derive(Default)]
struct Builder {
    entities: Vec<Value>,
    relationships: Vec<Value>,
    ids: BTreeMap<String, usize>,
    /// The classes a spec binds, so they aren't listed again as legacy.
    bound_ios: BTreeSet<String>,
    bound_android: BTreeSet<String>,
    pub duplicates: Vec<String>,
}

impl Builder {
    fn unique(&mut self, id: String) -> String {
        let count = self.ids.entry(id.clone()).or_default();
        *count += 1;
        if *count == 1 {
            id
        } else {
            self.duplicates.push(id.clone());
            format!("{id} #{count}")
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn container(&mut self, kind: &str, name: &str, signature: String, data: Value, bindings: &[Binding], expected: &[Platform], evidence: Vec<Value>) -> String {
        let id = self.unique(format!("{kind}:{name}"));
        let mut attributes = Vec::new();
        for platform in all_platforms(bindings, expected) {
            let value = bindings
                .iter()
                .find(|binding| binding.platform == platform)
                .map_or_else(|| MISSING.to_owned(), Binding::describe);
            attributes.push(json!({"name": platform.name(), "value": value}));
        }
        let mut data = data;
        data["signature"] = Value::from(signature);
        data["implementations"] = bindings.iter().map(Binding::to_json).collect();
        if !attributes.is_empty() {
            data["attributes"] = Value::from(attributes);
        }
        let mut evidence = evidence;
        evidence.extend(bindings.iter().map(Binding::evidence));
        self.entities.push(json!({
            "id": id, "kind": kind, "label": name, "confidence": "authoritative", "data": data, "evidence": evidence,
        }));
        id
    }

    fn member(&mut self, parent: &str, name: &str, kind: &str, signature: &str, attributes: Vec<(Platform, String)>, evidence: Vec<Value>, optional: bool) {
        let id = self.unique(format!("{parent}.{name}"));
        let mut data = json!({"signature": signature});
        if optional {
            data["optional"] = Value::Bool(true);
        }
        if !attributes.is_empty() {
            data["attributes"] = attributes
                .into_iter()
                .map(|(platform, value)| json!({"name": platform.name(), "value": value}))
                .collect();
        }
        self.entities.push(json!({
            "id": id, "kind": kind, "label": name, "confidence": "authoritative", "data": data, "evidence": evidence,
        }));
        self.relationships.push(relationship("contains", parent, &id));
    }
}

/// The platforms a module or component is listed for: those expected of it, and any it is bound on.
fn all_platforms(bindings: &[Binding], expected: &[Platform]) -> Vec<Platform> {
    let mut platforms: BTreeSet<Platform> = expected.iter().copied().collect();
    platforms.extend(bindings.iter().map(|binding| binding.platform));
    platforms.into_iter().collect()
}

/// The platforms a spec is expected on: those the project has sources for, narrowed to the one its file's name
/// limits it to.
fn expected(sources: &Sources, only: Option<Only>) -> Vec<Platform> {
    let mut platforms = Vec::new();
    if sources.ios.present && only != Some(Only::Android) {
        platforms.push(Platform::Ios);
    }
    if sources.android.present && only != Some(Only::Ios) {
        platforms.push(Platform::Android);
    }
    platforms
}

fn spec_evidence(path: &str, line: usize) -> Value {
    json!({"kind": "codegen-spec", "source": path, "location": {"line": line}})
}

/// Whether a module's class on a platform implements its member: a method by name (`getConstants` by the name each
/// platform's generated base asks for too), an event by emitting it.
fn module_member(binding: &Binding, member: &Member) -> Option<String> {
    let names: &[&str] = match member.name.as_str() {
        "getConstants" => &["getConstants", "constantsToExport", "getTypedExportedConstants"],
        name => &[name][..],
    };
    let (method, emits) = match binding.source {
        Source::Ios(class) => (names.iter().any(|name| class.methods.contains_key(*name)), class.emits.contains(&member.name)),
        Source::Android(class) => (names.iter().any(|name| class.has(name)), class.emits.contains(&member.name)),
        Source::Cpp(class) => (names.iter().any(|name| class.methods.contains_key(*name)), false),
    };
    match member.role {
        Role::Method | Role::Command => Some(if method { IMPLEMENTED } else { MISSING }.to_owned()),
        Role::Event if matches!(binding.source, Source::Cpp(_)) => None,
        Role::Event => Some(if emits { EMITTED } else { NOT_EMITTED }.to_owned()),
        Role::Prop => None,
    }
}

/// Whether a component's class on a platform implements its member: reads a prop (iOS) or sets it (Android), emits
/// an event, handles a command.
fn component_member(binding: &Binding, android: &Android, member: &Member) -> Option<String> {
    let name = &member.name;
    let implemented = match (binding.source, member.role) {
        (Source::Ios(class), Role::Prop) => class.props_read.contains(name) || class.view_properties.contains_key(name),
        (Source::Ios(class), Role::Event) => {
            return Some(if class.events.contains(name) || class.view_properties.contains_key(name) { EMITTED } else { NOT_EMITTED }.to_owned());
        }
        (Source::Ios(class), _) => class.methods.contains_key(name),
        (Source::Android(class), Role::Prop) => {
            class.has(&format!("set{}", upper_first(name))) || class.functions.iter().any(|f| f.react_prop.as_deref() == Some(name.as_str()))
        }
        (Source::Android(_), Role::Event) => {
            return Some(if android.event_names.contains(name) { EMITTED } else { NOT_EMITTED }.to_owned());
        }
        (Source::Android(class), _) => class.has(name),
        (Source::Cpp(_), _) => return None,
    };
    Some(if implemented { IMPLEMENTED } else { MISSING }.to_owned())
}

fn upper_first(name: &str) -> String {
    let mut chars = name.chars();
    chars.next().map_or_else(String::new, |first| first.to_uppercase().chain(chars).collect())
}

/// Each member's attribute on each platform: what `check` says the binding there does, `missing` where the module
/// has none.
fn member_attributes(member: &Member, bindings: &[Binding], platforms: &[Platform], check: impl Fn(&Binding, &Member) -> Option<String>) -> Vec<(Platform, String)> {
    platforms
        .iter()
        .filter_map(|platform| match bindings.iter().find(|binding| binding.platform == *platform) {
            Some(binding) if binding.via == Via::Provider => None,
            Some(binding) => check(binding, member).map(|value| (*platform, value)),
            None if member.role == Role::Prop => None,
            None => Some((*platform, MISSING.to_owned())),
        })
        .collect()
}

fn member_evidence(member: &Member, path: &str, bindings: &[Binding]) -> Vec<Value> {
    let mut evidence = vec![spec_evidence(path, member.line)];
    for binding in bindings {
        let line = match binding.source {
            Source::Ios(class) => class.methods.get(&member.name).map(|method| method.line),
            Source::Android(class) => class.function(&member.name).map(|function| function.line),
            Source::Cpp(class) => class.methods.get(&member.name).copied(),
        };
        if let Some(line) = line {
            evidence.push(json!({"kind": binding.platform.name(), "source": binding.path, "location": {"line": line}}));
        }
    }
    evidence
}

impl Sources {
    fn module_bindings(&self, spec: &ModuleSpec) -> Vec<Binding<'_>> {
        let mut bindings = Vec::new();
        let protocol = format!("{}Spec", spec.haste);
        let config = codegen::owner(&self.configs, &spec.path);
        let cpp = self.cpp.classes.iter().find(|class| class.spec == spec.haste);
        let configured = config.and_then(|config| config.ios_modules.get(&spec.name));
        let ios = self
            .ios
            .classes
            .values()
            .find(|class| class.implemented && class.protocols.contains(&protocol))
            .or_else(|| self.ios.classes.values().find(|class| class.implemented && class.jsi.as_deref() == Some(&spec.haste)))
            .map(|class| (class, Via::Spec))
            .or_else(|| {
                let class = configured.and_then(|name| self.ios.classes.get(name)).filter(|class| class.implemented)?;
                Some((class, if cpp.is_some() { Via::Provider } else { Via::Spec }))
            })
            .or_else(|| {
                let made = cpp?;
                let class = self.ios.classes.values().find(|class| class.provides.as_deref() == Some(&made.name))?;
                Some((class, Via::Provider))
            })
            .or_else(|| self.ios.registered(&spec.name).map(|class| (class, Via::Bridge)));
        if let Some((class, via)) = ios.filter(|_| spec.only != Some(Only::Android)) {
            bindings.push(ios_binding(class, &self.ios, via, &spec.name));
        }
        let android = self
            .android
            .classes
            .iter()
            .find(|class| class.spec() == Some(&spec.haste))
            .map(|class| (class, Via::Spec))
            .or_else(|| {
                self.android
                    .classes
                    .iter()
                    .find(|class| class.is_legacy_module() && self.android.module_name(class).as_deref() == Some(&spec.name))
                    .map(|class| (class, Via::Bridge))
            });
        if let Some((class, via)) = android.filter(|_| spec.only != Some(Only::Ios)) {
            bindings.push(android_binding(&self.android, class, via, Some(&spec.name)));
        }
        if let Some(class) = cpp {
            bindings.push(Binding {
                platform: Platform::Cpp,
                class: class.name.clone(),
                language: "C++",
                path: class.path.clone(),
                line: class.line,
                via: Via::Spec,
                registered_as: None,
                packages: None,
                source: Source::Cpp(class),
            });
        }
        bindings
    }

    fn component_bindings(&self, spec: &ComponentSpec) -> Vec<Binding<'_>> {
        let mut bindings = Vec::new();
        let config = codegen::owner(&self.configs, &spec.path);
        let configured = config.and_then(|config| config.ios_components.get(&spec.name));
        let ios = configured
            .and_then(|name| self.ios.classes.get(name))
            .filter(|class| class.implemented)
            .or_else(|| self.ios.classes.values().find(|class| class.component.as_deref() == Some(&spec.name)))
            .or_else(|| {
                let class = self.ios.component_functions.iter().find(|(_, name)| **name == spec.name)?.0;
                self.ios.classes.get(class)
            })
            .map(|class| (class, Via::Spec))
            .or_else(|| {
                let manager = format!("{}Manager", spec.name);
                self.ios
                    .classes
                    .values()
                    .find(|class| class.is_view_manager() && matches!(class.module_name.as_deref(), Some(name) if name == manager || name == spec.name))
                    .map(|class| (class, Via::Bridge))
            });
        if let Some((class, via)) = ios.filter(|_| spec.only != Some(Only::Android)) {
            let mut binding = ios_binding(class, &self.ios, via, &spec.name);
            binding.registered_as = None;
            bindings.push(binding);
        }
        let android = self
            .android
            .classes
            .iter()
            .find(|class| class.component() == Some(&spec.name))
            .map(|class| (class, Via::Spec))
            .or_else(|| {
                self.android
                    .classes
                    .iter()
                    .find(|class| class.is_view_manager() && self.android.module_name(class).as_deref() == Some(&spec.name))
                    .map(|class| (class, Via::Bridge))
            });
        if let Some((class, via)) = android.filter(|_| spec.only != Some(Only::Ios)) {
            bindings.push(android_binding(&self.android, class, via, Some(&spec.name)));
        }
        bindings
    }
}

/// One native module or component a spec doesn't declare, merged across platforms by the name it registers.
#[derive(Default)]
struct Legacy<'a> {
    ios: Option<&'a ios::Class>,
    android: Option<&'a android::Class>,
}

/// The entities and relationships of everything `sources` declares, and the IDs more than one declaration claimed.
pub fn extraction(sources: &Sources) -> (Vec<Value>, Vec<Value>, Vec<String>) {
    let mut builder = Builder::default();
    for spec in &sources.modules {
        let bindings = sources.module_bindings(spec);
        remember(&mut builder, &bindings);
        let cpp = bindings.iter().any(|binding| binding.platform == Platform::Cpp);
        // A pure C++ module's methods are its C++ class's; iOS and Android only provide it.
        let platforms = if cpp { vec![Platform::Cpp] } else { expected(sources, spec.only) };
        let config = codegen::owner(&sources.configs, &spec.path);
        let data = json!({
            "name": spec.name, "binding": "TurboModule", "spec": spec.path,
            "codegen": config.and_then(|config| config.name.clone()),
        });
        let evidence = vec![spec_evidence(&spec.path, spec.line)];
        let id = builder.container("module", &spec.name, format!("TurboModule spec {}", spec.haste), data, &bindings, &platforms, evidence);
        for member in &spec.members {
            let attributes = member_attributes(member, &bindings, &platforms, module_member);
            let evidence = member_evidence(member, &spec.path, &bindings);
            builder.member(&id, &member.name, member.role.kind(), &member.signature, attributes, evidence, member.optional);
        }
    }
    for spec in &sources.components {
        let bindings = sources.component_bindings(spec);
        remember(&mut builder, &bindings);
        let platforms = expected(sources, spec.only);
        let config = codegen::owner(&sources.configs, &spec.path);
        let data = json!({
            "name": spec.name, "binding": "Fabric", "spec": spec.path,
            "codegen": config.and_then(|config| config.name.clone()),
        });
        let evidence = vec![spec_evidence(&spec.path, spec.line)];
        let id = builder.container("component", &spec.name, format!("Fabric component spec {}", spec.haste), data, &bindings, &platforms, evidence);
        for member in &spec.members {
            let attributes = member_attributes(member, &bindings, &platforms, |binding, member| component_member(binding, &sources.android, member));
            let evidence = member_evidence(member, &spec.path, &bindings);
            builder.member(&id, &member.name, member.role.kind(), &member.signature, attributes, evidence, member.optional);
        }
    }
    legacy(sources, &mut builder);
    let duplicates = std::mem::take(&mut builder.duplicates);
    (builder.entities, builder.relationships, duplicates)
}

fn remember(builder: &mut Builder, bindings: &[Binding]) {
    for binding in bindings {
        match binding.platform {
            Platform::Ios => builder.bound_ios.insert(binding.class.clone()),
            Platform::Android => builder.bound_android.insert(binding.class.clone()),
            Platform::Cpp => false,
        };
    }
}

/// The legacy modules and view managers no spec binds, by the name each registers.
fn legacy(sources: &Sources, builder: &mut Builder) {
    let mut modules: BTreeMap<String, Legacy> = BTreeMap::new();
    let mut views: BTreeMap<String, Legacy> = BTreeMap::new();
    for class in sources.ios.classes.values() {
        if builder.bound_ios.contains(&class.name) || !class.exported {
            continue;
        }
        let name = class.module_name.clone().unwrap_or_else(|| ios::default_module_name(&class.name));
        if class.is_view_manager() {
            let name = name.strip_suffix("Manager").filter(|name| !name.is_empty()).unwrap_or(&name).to_owned();
            views.entry(name).or_default().ios = Some(class);
        } else {
            modules.entry(name).or_default().ios = Some(class);
        }
    }
    for class in &sources.android.classes {
        if builder.bound_android.contains(&class.name) || class.component().is_some() {
            continue;
        }
        let name = sources.android.module_name(class).unwrap_or_else(|| class.name.clone());
        if class.is_view_manager() {
            views.entry(name).or_default().android = Some(class);
        } else if class.is_legacy_module() {
            modules.entry(name).or_default().android = Some(class);
        }
    }
    let platforms = expected(sources, None);
    for (name, found) in &modules {
        let bindings = legacy_bindings(sources, found, name);
        let data = json!({"name": name, "binding": "legacy"});
        let id = builder.container("module", name, "legacy bridge module".to_owned(), data, &bindings, &platforms, Vec::new());
        // Each method either platform exports, with each platform's declaration of it.
        let mut methods: BTreeMap<String, BTreeMap<Platform, (String, String, usize)>> = BTreeMap::new();
        if let Some(class) = found.ios {
            for (js, method) in class.methods.iter().filter(|(_, method)| method.exported) {
                let path = bindings.iter().find(|b| b.platform == Platform::Ios).map_or(class.path.clone(), |_| class.path.clone());
                methods.entry(js.clone()).or_default().insert(Platform::Ios, (method.selector.clone(), path, method.line));
            }
        }
        if let Some(class) = found.android {
            for function in class.functions.iter().filter(|function| function.react_method) {
                methods
                    .entry(function.name.clone())
                    .or_default()
                    .insert(Platform::Android, (function.declaration.clone(), class.path.clone(), function.line));
            }
        }
        for (method, declared) in methods {
            let attributes = platforms
                .iter()
                .map(|platform| (*platform, declared.get(platform).map_or_else(|| MISSING.to_owned(), |(declaration, _, _)| declaration.clone())))
                .collect();
            let evidence = declared
                .iter()
                .map(|(platform, (_, path, line))| json!({"kind": platform.name(), "source": path, "location": {"line": line}}))
                .collect();
            builder.member(&id, &method, "method", "legacy bridge method", attributes, evidence, false);
        }
    }
    for (name, found) in &views {
        let bindings = legacy_bindings(sources, found, name);
        let data = json!({"name": name, "binding": "legacy"});
        let id = builder.container("component", name, "legacy view manager".to_owned(), data, &bindings, &platforms, Vec::new());
        let mut props: BTreeMap<String, BTreeMap<Platform, (String, usize)>> = BTreeMap::new();
        if let Some(class) = found.ios {
            for (prop, line) in &class.view_properties {
                props.entry(prop.clone()).or_default().insert(Platform::Ios, (class.path.clone(), *line));
            }
        }
        if let Some(class) = found.android {
            for function in &class.functions {
                if let Some(prop) = &function.react_prop {
                    props.entry(prop.clone()).or_default().insert(Platform::Android, (class.path.clone(), function.line));
                }
            }
        }
        for (prop, declared) in props {
            let attributes = platforms
                .iter()
                .map(|platform| (*platform, if declared.contains_key(platform) { IMPLEMENTED } else { MISSING }.to_owned()))
                .collect();
            let evidence = declared
                .iter()
                .map(|(platform, (path, line))| json!({"kind": platform.name(), "source": path, "location": {"line": line}}))
                .collect();
            builder.member(&id, &prop, "property", "legacy view property", attributes, evidence, false);
        }
    }
}

fn legacy_bindings<'a>(sources: &'a Sources, found: &Legacy<'a>, name: &str) -> Vec<Binding<'a>> {
    let mut bindings = Vec::new();
    if let Some(class) = found.ios {
        let mut binding = ios_binding(class, &sources.ios, Via::Spec, name);
        binding.registered_as = None;
        bindings.push(binding);
    }
    if let Some(class) = found.android {
        bindings.push(android_binding(&sources.android, class, Via::Spec, None));
    }
    bindings
}
