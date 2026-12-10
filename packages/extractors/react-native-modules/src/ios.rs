//! iOS sources: the Objective-C classes that bind to React Native, read from `.h`, `.m` and `.mm` files without
//! Xcode. A class binds a TurboModule by conforming to the protocol codegen generates for its spec
//! (`<NativeClipboardSpec>`) or returning its JSI class from `getTurboModule:`; a Fabric component by providing its
//! component descriptor (`concreteComponentDescriptorProvider<RingComponentDescriptor>`) or its `RingCls()` function;
//! a legacy module by the bridge macros (`RCT_EXPORT_MODULE`, `RCT_EXPORT_METHOD`, and `RCT_EXTERN_MODULE` /
//! `RCT_EXTERN_METHOD` for a Swift class); a legacy view manager by `RCT_EXPORT_VIEW_PROPERTY`. Swift files are read
//! only to find the class an `RCT_EXTERN_MODULE` exposes.

use crate::lex::{Lines, literal, strip};
use regex::Regex;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::LazyLock;

/// One method a class implements or exports: the name JS calls it by, how it is declared (its selector), and where.
#[derive(Clone, Debug)]
pub struct Method {
    pub selector: String,
    pub line: usize,
    /// Exported with a bridge macro (`RCT_EXPORT_METHOD` and its kin), not only implemented.
    pub exported: bool,
}

/// One Objective-C class, merged across its `@interface` and `@implementation` blocks.
#[derive(Clone, Debug, Default)]
pub struct Class {
    pub name: String,
    /// Where it is implemented (or declared, when no file implements it): its file, line and language.
    pub path: String,
    pub line: usize,
    pub language: &'static str,
    /// Some file implements it (`@implementation`, or `RCT_EXTERN_MODULE` for a Swift class).
    pub implemented: bool,
    pub superclass: Option<String>,
    pub protocols: BTreeSet<String>,
    /// The name a bridge macro or `+moduleName` registers it under.
    pub module_name: Option<String>,
    pub exported: bool,
    /// `RCT_EXTERN_MODULE`: it exposes a Swift class.
    pub external: bool,
    pub methods: BTreeMap<String, Method>,
    /// The `NativeFooSpecJSI` its `getTurboModule:` returns, as the spec's name (`NativeFoo`).
    pub jsi: Option<String>,
    /// Another class its `getTurboModule:` makes: a pure C++ module it provides.
    pub provides: Option<String>,
    /// The component whose descriptor it provides.
    pub component: Option<String>,
    pub view_properties: BTreeMap<String, usize>,
    /// What its files read from props (`newViewProps.progress`), the events they emit (`->onComplete(`) and the
    /// module events they emit (`emitOnChange`), by name.
    pub props_read: BTreeSet<String>,
    pub events: BTreeSet<String>,
    pub emits: BTreeSet<String>,
    pub files: BTreeSet<String>,
}

impl Class {
    pub fn is_view_manager(&self) -> bool {
        self.superclass.as_deref() == Some("RCTViewManager") || !self.view_properties.is_empty()
    }
}

/// A Swift class exposed to Objective-C, by the name it is exposed under.
#[derive(Clone, Debug)]
pub struct SwiftClass {
    pub path: String,
    pub line: usize,
}

/// Everything the iOS sources declare.
#[derive(Debug, Default)]
pub struct Ios {
    pub classes: BTreeMap<String, Class>,
    /// Component names by the class their `<Name>Cls()` function returns.
    pub component_functions: BTreeMap<String, String>,
    pub swift: BTreeMap<String, SwiftClass>,
    /// Whether any iOS source was read.
    pub present: bool,
}

static INTERFACE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"@interface\s+(\w+)\s*(?::\s*(\w+)\s*)?(?:\(\s*\w*\s*\)\s*)?(?:<([^>]*)>)?").unwrap());
static EXTERN_MODULE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"@interface\s+RCT_EXTERN_(REMAP_)?MODULE\s*\(\s*(\w+)\s*,\s*(\w+)(?:\s*,\s*(\w+))?\s*\)").unwrap());
static IMPLEMENTATION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"@implementation\s+(\w+)").unwrap());
static END: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"@end\b").unwrap());
static EXPORT_MODULE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\bRCT_EXPORT_(?:MODULE|PRE_REGISTERED_MODULE)\s*\(\s*(\w*)\s*\)|\bRCT_EXPORT_MODULE_NO_LOAD\s*\(\s*(\w*)\s*,").unwrap()
});
static MODULE_NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"\+\s*\(\s*NSString\s*\*\s*\)\s*moduleName\s*\{\s*return\s+(@"[^"]*")"#).unwrap());
static METHOD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^\s*[-+]\s*\(([^()]*)\)\s*(\w+)").unwrap());
static EXPORT_METHOD: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\bRCT_(?:EXPORT|EXTERN)_(METHOD|REMAP_METHOD|BLOCKING_SYNCHRONOUS_METHOD|_BLOCKING_SYNCHRONOUS_METHOD|SYNCHRONOUS_TYPED_METHOD)\s*\(").unwrap()
});
static VIEW_PROPERTY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\bRCT_(?:EXPORT|CUSTOM|REMAP)_VIEW_PROPERTY\s*\(\s*(\w+)").unwrap());
static JSI: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"make_shared\s*<\s*(?:[\w:]*::)?(\w+?)(SpecJSI)?\s*>").unwrap());
static DESCRIPTOR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"concreteComponentDescriptorProvider\s*<\s*(?:[\w:]*::)?(\w+)ComponentDescriptor\s*>").unwrap());
static COMPONENT_FUNCTION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"Class\s*<\s*RCTComponentViewProtocol\s*>\s*(\w+)Cls\s*\(\s*(?:void)?\s*\)\s*\{\s*return\s+\[?\s*(\w+)").unwrap()
});
/// A prop read from a props value: `newViewProps.progress`, `props->progress`, `std::static_pointer_cast<…>(_props)->progress`.
static PROPS_READ: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[Pp]rops\s*\)?\s*(?:\.|->)\s*(\w+)").unwrap());
static DEFINE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"#define\s+(\w+)\s*\(\s*(\w+)\s*\)((?:[^\n]*\\\n)*[^\n]*)").unwrap());
static EVENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:->|\.)\s*(on[A-Z]\w*)\s*\(").unwrap());
static EMIT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\bemit(On[A-Z]\w*)\b").unwrap());
static SELECTOR_PART: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(\w+)\s*:").unwrap());
static SWIFT_CLASS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"@objc\s*(?:\(\s*(\w+)\s*\))?\s*(?:(?:public|open|final|internal)\s+)*class\s+(\w+)").unwrap());

/// The language of an iOS source, by its extension.
fn language(path: &str) -> &'static str {
    if path.ends_with(".mm") {
        "Objective-C++"
    } else if path.ends_with(".swift") {
        "Swift"
    } else {
        "Objective-C"
    }
}

/// Whether `path` is an iOS source this reader reads.
pub fn source(path: &str) -> bool {
    [".h", ".m", ".mm", ".swift"].iter().any(|extension| path.ends_with(extension))
}

/// The name RN registers a class under when `RCT_EXPORT_MODULE()` names none: the class's, without an `RCT` or `RK`
/// prefix.
pub fn default_module_name(class: &str) -> String {
    class
        .strip_prefix("RCT")
        .or_else(|| class.strip_prefix("RK"))
        .unwrap_or(class)
        .to_owned()
}

/// A macro's argument list text, from the `(` that ends `matched`.
fn arguments(text: &str, open: usize) -> Option<&str> {
    let end = crate::lex::close(text, open)?;
    Some(&text[open + 1..end])
}

/// An Objective-C selector from a method declaration: `share:(NSString *)url title:(NSString *)title` reads
/// `share:title:`; `selection` reads `selection`.
fn selector(declaration: &str) -> String {
    let mut bare = String::new();
    let mut depth = 0usize;
    for c in declaration.chars() {
        match c {
            '(' => depth += 1,
            ')' => depth = depth.saturating_sub(1),
            _ if depth == 0 => bare.push(c),
            _ => {}
        }
    }
    let parts: Vec<&str> = SELECTOR_PART
        .captures_iter(&bare)
        .map(|c| c.get(1).map_or("", |m| m.as_str()))
        .collect();
    if parts.is_empty() {
        bare.split_whitespace().next().unwrap_or_default().to_owned()
    } else {
        parts.iter().map(|part| format!("{part}:")).collect()
    }
}

impl Ios {
    fn class(&mut self, name: &str, path: &str, line: usize) -> &mut Class {
        self.classes.entry(name.to_owned()).or_insert_with(|| Class {
            name: name.to_owned(),
            path: path.to_owned(),
            line,
            language: language(path),
            ..Class::default()
        })
    }

    /// Reads one iOS source.
    pub fn read(&mut self, path: &str, source: &str) {
        self.present = true;
        let text = strip(source);
        let lines = Lines::new(&text);
        if path.ends_with(".swift") {
            for class in SWIFT_CLASS.captures_iter(&text) {
                let exposed = class.get(1).or(class.get(2)).map_or("", |m| m.as_str());
                let line = lines.at(class.get(0).map_or(0, |m| m.start()));
                self.swift.entry(exposed.to_owned()).or_insert(SwiftClass {
                    path: path.to_owned(),
                    line,
                });
            }
            return;
        }
        let mut props_read: BTreeSet<String> = PROPS_READ.captures_iter(&text).map(|c| c[1].to_owned()).collect();
        props_read.extend(macro_props(&text));
        let events: BTreeSet<String> = EVENT.captures_iter(&text).map(|c| c[1].to_owned()).collect();
        let emits: BTreeSet<String> = EMIT.captures_iter(&text).map(|c| lower_first(&c[1])).collect();
        let mut here = Vec::new();
        for interface in INTERFACE.captures_iter(&text) {
            let name = &interface[1];
            if name.starts_with("RCT_EXTERN") {
                continue;
            }
            let line = lines.at(interface.get(0).map_or(0, |m| m.start()));
            let class = self.class(name, path, line);
            if let Some(superclass) = interface.get(2) {
                class.superclass = Some(superclass.as_str().to_owned());
            }
            if let Some(protocols) = interface.get(3) {
                class
                    .protocols
                    .extend(protocols.as_str().split(',').map(|p| p.trim().to_owned()).filter(|p| !p.is_empty()));
            }
            class.files.insert(path.to_owned());
            here.push(name.to_owned());
        }
        for external in EXTERN_MODULE.captures_iter(&text) {
            let start = external.get(0).map_or(0, |m| m.start());
            let remap = external.get(1).is_some();
            let (js, objc, superclass) = if remap {
                (
                    external[2].to_owned(),
                    external[3].to_owned(),
                    external.get(4).map(|m| m.as_str().to_owned()),
                )
            } else {
                (external[2].to_owned(), external[2].to_owned(), Some(external[3].to_owned()))
            };
            let end = END.find_at(&text, start).map_or(text.len(), |m| m.start());
            let body = &text[start..end];
            let line = lines.at(start);
            let class = self.class(&objc, path, line);
            (class.path, class.line, class.language) = (path.to_owned(), line, "Swift");
            class.superclass = superclass;
            class.module_name = Some(js);
            class.implemented = true;
            class.exported = true;
            class.external = true;
            class.files.insert(path.to_owned());
            read_exported(class, body, start, &lines);
        }
        for implementation in IMPLEMENTATION.captures_iter(&text) {
            let start = implementation.get(0).map_or(0, |m| m.start());
            let end = END.find_at(&text, start).map_or(text.len(), |m| m.start());
            let body = &text[start..end];
            let line = lines.at(start);
            let class = self.class(&implementation[1], path, line);
            (class.path, class.line, class.language) = (path.to_owned(), line, language(path));
            class.implemented = true;
            class.files.insert(path.to_owned());
            if let Some(export) = EXPORT_MODULE.captures(body) {
                class.exported = true;
                let named = export.get(1).or(export.get(2)).map_or("", |m| m.as_str());
                class.module_name = Some(if named.is_empty() {
                    default_module_name(&class.name)
                } else {
                    named.to_owned()
                });
            }
            if let Some(name) = MODULE_NAME.captures(body).and_then(|c| literal(&c[1]).map(str::to_owned)) {
                class.module_name = Some(name);
            }
            for method in METHOD.captures_iter(body) {
                let at = method.get(2).map_or(0, |m| m.start());
                let declaration_end = body[at..].find(['{', ';']).map_or(body.len(), |end| at + end);
                class.methods.entry(method[2].to_owned()).or_insert(Method {
                    selector: selector(&body[at..declaration_end]),
                    line: lines.at(start + at),
                    exported: false,
                });
            }
            read_exported(class, body, start, &lines);
            for property in VIEW_PROPERTY.captures_iter(body) {
                let line = lines.at(start + property.get(0).map_or(0, |m| m.start()));
                class.view_properties.entry(property[1].to_owned()).or_insert(line);
            }
            for made in JSI.captures_iter(body) {
                if made.get(2).is_some() {
                    class.jsi = Some(made[1].to_owned());
                } else if body.contains("getTurboModule") && made[1].starts_with("Native") {
                    class.provides = Some(made[1].to_owned());
                }
            }
            if let Some(descriptor) = DESCRIPTOR.captures(body) {
                class.component = Some(descriptor[1].to_owned());
            }
            here.push(implementation[1].to_owned());
        }
        for function in COMPONENT_FUNCTION.captures_iter(&text) {
            self.component_functions.insert(function[2].to_owned(), function[1].to_owned());
        }
        for name in here {
            if let Some(class) = self.classes.get_mut(&name) {
                class.props_read.extend(props_read.iter().cloned());
                class.events.extend(events.iter().cloned());
                class.emits.extend(emits.iter().cloned());
            }
        }
    }

    /// The class registered under the module name `name`.
    pub fn registered(&self, name: &str) -> Option<&Class> {
        self.classes
            .values()
            .find(|class| class.module_name.as_deref() == Some(name) && !class.is_view_manager())
    }
}

/// The props a file reads through its own macros: a `#define REMAP_PROP(name)` whose body reads `newViewProps.name`
/// reads each prop it is invoked with (`REMAP_PROP(scrollEnabled)`).
fn macro_props(text: &str) -> Vec<String> {
    let mut props = Vec::new();
    for define in DEFINE.captures_iter(text) {
        let reads =
            Regex::new(&format!(r"[Pp]rops\s*(?:\.|->)\s*{}\b", regex::escape(&define[2]))).is_ok_and(|reads| reads.is_match(&define[3]));
        let Ok(invocation) = Regex::new(&format!(r"\b{}\s*\(\s*(\w+)\s*\)", regex::escape(&define[1]))) else {
            continue;
        };
        if reads {
            props.extend(
                invocation
                    .captures_iter(text)
                    .map(|c| c[1].to_owned())
                    .filter(|prop| prop != &define[2]),
            );
        }
    }
    props
}

/// The methods `body` (starting at `offset`) exports with the bridge's macros.
fn read_exported(class: &mut Class, body: &str, offset: usize, lines: &Lines) {
    for export in EXPORT_METHOD.captures_iter(body) {
        let Some(whole) = export.get(0) else { continue };
        let Some(arguments) = arguments(body, whole.end() - 1) else {
            continue;
        };
        let (js, declaration) = match &export[1] {
            "REMAP_METHOD" => {
                let (js, rest) = arguments.split_once(',').unwrap_or(("", arguments));
                (js.trim().to_owned(), rest)
            }
            "SYNCHRONOUS_TYPED_METHOD" => ("".to_owned(), arguments.split_once(',').map_or(arguments, |(_, rest)| rest)),
            _ => ("".to_owned(), arguments),
        };
        let selector = selector(declaration);
        let js = if js.is_empty() {
            selector.split(':').next().unwrap_or_default().to_owned()
        } else {
            js
        };
        class.methods.insert(
            js,
            Method {
                selector,
                line: lines.at(offset + whole.start()),
                exported: true,
            },
        );
    }
}

pub fn lower_first(name: &str) -> String {
    let mut chars = name.chars();
    chars
        .next()
        .map_or_else(String::new, |first| first.to_lowercase().chain(chars).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selectors_drop_types_and_names() {
        assert_eq!(
            selector("share:(NSString *)url title:(NSString *)title resolve:(RCTPromiseResolveBlock)resolve"),
            "share:title:resolve:"
        );
        assert_eq!(selector("selection"), "selection");
        assert_eq!(default_module_name("RCTShareSheet"), "ShareSheet");
    }

    #[test]
    fn props_read_through_a_macro() {
        let text = "#define REMAP_PROP(name)                    \\\n    if (oldViewProps.name != newViewProps.name) { \\\n        _view.name = newViewProps.name;           \\\n    }\n\n    REMAP_PROP(scrollEnabled)\n    REMAP_PROP(bounces)\n";
        assert_eq!(macro_props(text), ["scrollEnabled", "bounces"]);
        let cast = "switch (std::static_pointer_cast<const RingProps>(_props)->corner) {}";
        assert_eq!(PROPS_READ.captures(cast).map(|c| c[1].to_owned()).as_deref(), Some("corner"));
    }

    #[test]
    fn a_remapped_extern_module_and_its_methods() {
        let mut ios = Ios::default();
        ios.read(
            "ios/Bridge.m",
            "@interface RCT_EXTERN_REMAP_MODULE(Vault, VaultModule, NSObject)\nRCT_EXTERN_REMAP_METHOD(read, readKey:(NSString *)key resolve:(RCTPromiseResolveBlock)resolve)\nRCT_EXTERN__BLOCKING_SYNCHRONOUS_METHOD(size)\n@end\n",
        );
        let class = &ios.classes["VaultModule"];
        assert_eq!(class.module_name.as_deref(), Some("Vault"));
        assert!(class.external);
        assert_eq!(class.methods["read"].selector, "readKey:resolve:");
        assert!(class.methods.contains_key("size"));
    }
}
