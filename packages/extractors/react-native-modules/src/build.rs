//! The `api/v0` extraction: each native module and component a spec declares, linked to the classes that implement
//! it on each platform, then the legacy modules and view managers no spec declares. A module or component is one
//! entity, its methods, events, props and commands entities it contains, and what each platform implements its
//! attributes, so a comparison shows `implemented` turn `missing` beside the signature.

use crate::bind::{Binding, Platform, Sources};
use crate::codegen;
use crate::members::{MISSING, component_member, member_attributes, member_evidence, module_member, spec_evidence};
use crate::spec::Only;
use projections_extractor_sdk::relationship;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

/// Builds entities and relationships, tracking the IDs already given so duplicates are numbered.
#[derive(Default)]
pub struct Builder {
    entities: Vec<Value>,
    relationships: Vec<Value>,
    ids: BTreeMap<String, usize>,
    /// The classes a spec binds, so they aren't listed again as legacy.
    pub bound_ios: BTreeSet<String>,
    pub bound_android: BTreeSet<String>,
    /// The names specs declare: a legacy class registering one is the old architecture's path to it, not another.
    pub spec_names: BTreeSet<String>,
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
    pub fn container(
        &mut self,
        kind: &str,
        name: &str,
        signature: String,
        data: Value,
        bindings: &[Binding],
        expected: &[Platform],
        evidence: Vec<Value>,
    ) -> String {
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

    pub fn member(
        &mut self,
        parent: &str,
        name: &str,
        kind: &str,
        signature: &str,
        attributes: Vec<(Platform, String)>,
        evidence: Vec<Value>,
        optional: bool,
    ) {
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
pub fn expected(sources: &Sources, only: Option<Only>) -> Vec<Platform> {
    let mut platforms = Vec::new();
    if sources.ios.present && only != Some(Only::Android) {
        platforms.push(Platform::Ios);
    }
    if sources.android.present && only != Some(Only::Ios) {
        platforms.push(Platform::Android);
    }
    platforms
}

/// The entities and relationships of everything `sources` declares, and the IDs more than one declaration claimed.
pub fn extraction(sources: &Sources) -> (Vec<Value>, Vec<Value>, Vec<String>) {
    let mut builder = Builder::default();
    builder.spec_names = sources
        .modules
        .iter()
        .map(|spec| spec.name.clone())
        .chain(sources.components.iter().map(|spec| spec.name.clone()))
        .collect();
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
        let id = builder.container(
            "module",
            &spec.name,
            format!("TurboModule spec {}", spec.haste),
            data,
            &bindings,
            &platforms,
            evidence,
        );
        for member in &spec.members {
            let attributes = member_attributes(member, &bindings, &platforms, module_member);
            let evidence = member_evidence(member, &spec.path, &bindings);
            builder.member(
                &id,
                &member.name,
                member.role.kind(),
                &member.signature,
                attributes,
                evidence,
                member.optional,
            );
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
        let id = builder.container(
            "component",
            &spec.name,
            format!("Fabric component spec {}", spec.haste),
            data,
            &bindings,
            &platforms,
            evidence,
        );
        for member in &spec.members {
            let attributes = member_attributes(member, &bindings, &platforms, |binding, member| {
                component_member(binding, &sources.android, member)
            });
            let evidence = member_evidence(member, &spec.path, &bindings);
            builder.member(
                &id,
                &member.name,
                member.role.kind(),
                &member.signature,
                attributes,
                evidence,
                member.optional,
            );
        }
    }
    crate::legacy::legacy(sources, &mut builder);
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
