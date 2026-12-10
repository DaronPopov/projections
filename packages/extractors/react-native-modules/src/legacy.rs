//! The legacy bridge modules and view managers no spec binds, merged across platforms by the name each registers.

use crate::android;
use crate::bind::{Binding, Platform, Sources, Via, android_binding, ios_binding};
use crate::build::{Builder, expected};
use crate::ios;
use crate::members::{IMPLEMENTED, MISSING};
use serde_json::json;
use std::collections::BTreeMap;

/// One native module or component a spec doesn't declare, merged across platforms by the name it registers.
#[derive(Default)]
struct Legacy<'a> {
    ios: Option<&'a ios::Class>,
    android: Option<&'a android::Class>,
}

/// The legacy modules and view managers no spec binds, by the name each registers.
pub fn legacy(sources: &Sources, builder: &mut Builder) {
    let mut modules: BTreeMap<String, Legacy> = BTreeMap::new();
    let mut views: BTreeMap<String, Legacy> = BTreeMap::new();
    for class in sources.ios.classes.values() {
        if builder.bound_ios.contains(&class.name) || !class.exported {
            continue;
        }
        let name = class.module_name.clone().unwrap_or_else(|| ios::default_module_name(&class.name));
        if class.is_view_manager() {
            let name = name
                .strip_suffix("Manager")
                .filter(|name| !name.is_empty())
                .unwrap_or(&name)
                .to_owned();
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
    modules.retain(|name, _| !builder.spec_names.contains(name));
    views.retain(|name, _| !builder.spec_names.contains(name));
    let platforms = expected(sources, None);
    for (name, found) in &modules {
        let bindings = legacy_bindings(sources, found, name);
        let data = json!({"name": name, "binding": "legacy"});
        let id = builder.container(
            "module",
            name,
            "legacy bridge module".to_owned(),
            data,
            &bindings,
            &platforms,
            Vec::new(),
        );
        // Each method either platform exports, with each platform's declaration of it.
        let mut methods: BTreeMap<String, BTreeMap<Platform, (String, String, usize)>> = BTreeMap::new();
        if let Some(class) = found.ios {
            for (js, method) in class.methods.iter().filter(|(_, method)| method.exported) {
                let path = bindings
                    .iter()
                    .find(|b| b.platform == Platform::Ios)
                    .map_or(class.path.clone(), |_| class.path.clone());
                methods
                    .entry(js.clone())
                    .or_default()
                    .insert(Platform::Ios, (method.selector.clone(), path, method.line));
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
                .map(|platform| {
                    (
                        *platform,
                        declared
                            .get(platform)
                            .map_or_else(|| MISSING.to_owned(), |(declaration, _, _)| declaration.clone()),
                    )
                })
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
        let id = builder.container(
            "component",
            name,
            "legacy view manager".to_owned(),
            data,
            &bindings,
            &platforms,
            Vec::new(),
        );
        let mut props: BTreeMap<String, BTreeMap<Platform, (String, usize)>> = BTreeMap::new();
        if let Some(class) = found.ios {
            for (prop, line) in &class.view_properties {
                props
                    .entry(prop.clone())
                    .or_default()
                    .insert(Platform::Ios, (class.path.clone(), *line));
            }
        }
        if let Some(class) = found.android {
            for function in &class.functions {
                if let Some(prop) = &function.react_prop {
                    props
                        .entry(prop.clone())
                        .or_default()
                        .insert(Platform::Android, (class.path.clone(), function.line));
                }
            }
        }
        for (prop, declared) in props {
            let attributes = platforms
                .iter()
                .map(|platform| {
                    (
                        *platform,
                        if declared.contains_key(platform) { IMPLEMENTED } else { MISSING }.to_owned(),
                    )
                })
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
