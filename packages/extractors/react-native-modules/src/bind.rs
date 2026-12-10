//! Which class implements each spec on each platform: the one that conforms to, extends or derives from what codegen
//! generates from the spec, else one codegenConfig names, else one registering the spec's name with the bridge.

use crate::android::{self, Android};
use crate::codegen::{self, Config};
use crate::cpp::{self, Cpp};
use crate::ios::{self, Ios};
use crate::spec::{ComponentSpec, ModuleSpec, Only};
use serde_json::{Value, json};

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
pub enum Platform {
    Ios,
    Android,
    Cpp,
}

impl Platform {
    pub fn name(self) -> &'static str {
        match self {
            Platform::Ios => "ios",
            Platform::Android => "android",
            Platform::Cpp => "cpp",
        }
    }
}

/// How a class is bound to what it implements.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Via {
    /// The code codegen generates from the spec: its protocol, abstract class, C++ base or component interface.
    Spec,
    /// The spec's name, registered with the bridge's macros or base classes and not the generated code: the legacy
    /// interop layer runs it, unchecked against the spec.
    Bridge,
    /// It makes a pure C++ module for iOS (`ios.modules` / `modulesProvider`), and implements none of its methods.
    Provider,
}

/// One platform's implementation of a module or component.
pub struct Binding<'a> {
    pub platform: Platform,
    pub class: String,
    pub language: &'static str,
    pub path: String,
    pub line: usize,
    pub via: Via,
    /// The name the class registers under, when it registers one other than the spec's.
    pub registered_as: Option<String>,
    /// The Android packages that register it; `None` on other platforms.
    pub packages: Option<Vec<String>>,
    pub source: Source<'a>,
}

#[derive(Clone, Copy)]
pub enum Source<'a> {
    Ios(&'a ios::Class),
    Android(&'a android::Class),
    Cpp(&'a cpp::Class),
}

impl Binding<'_> {
    /// The attribute value naming it: `ClipboardModule (Kotlin) via DeviceToolkitPackage`.
    pub fn describe(&self) -> String {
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

    pub fn to_json(&self) -> Value {
        json!({"platform": self.platform.name(), "class": self.class, "language": self.language, "path": self.path})
    }

    pub fn evidence(&self) -> Value {
        json!({"kind": self.platform.name(), "source": self.path, "location": {"line": self.line}})
    }
}

pub fn ios_binding<'a>(class: &'a ios::Class, swift: &Ios, via: Via, expected: &str) -> Binding<'a> {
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

pub fn android_binding<'a>(android: &Android, class: &'a android::Class, via: Via, expected: Option<&str>) -> Binding<'a> {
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

impl Sources {
    pub fn module_bindings(&self, spec: &ModuleSpec) -> Vec<Binding<'_>> {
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
            .or_else(|| {
                self.ios
                    .classes
                    .values()
                    .find(|class| class.implemented && class.jsi.as_deref() == Some(&spec.haste))
            })
            .map(|class| (class, Via::Spec))
            .or_else(|| {
                let class = configured
                    .and_then(|name| self.ios.classes.get(name))
                    .filter(|class| class.implemented)?;
                Some((class, if cpp.is_some() { Via::Provider } else { Via::Spec }))
            })
            .or_else(|| {
                let made = cpp?;
                let class = self
                    .ios
                    .classes
                    .values()
                    .find(|class| class.provides.as_deref() == Some(&made.name))?;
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

    pub fn component_bindings(&self, spec: &ComponentSpec) -> Vec<Binding<'_>> {
        let mut bindings = Vec::new();
        let config = codegen::owner(&self.configs, &spec.path);
        let configured = config.and_then(|config| config.ios_components.get(&spec.name));
        let ios = configured
            .and_then(|name| self.ios.classes.get(name))
            .filter(|class| class.implemented)
            .or_else(|| {
                self.ios
                    .classes
                    .values()
                    .find(|class| class.component.as_deref() == Some(&spec.name))
            })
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
                    .find(|class| {
                        class.is_view_manager()
                            && matches!(class.module_name.as_deref(), Some(name) if name == manager || name == spec.name)
                    })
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
