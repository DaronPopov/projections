//! Android sources: the Kotlin and Java classes that bind to React Native, read without Gradle. A class binds a
//! TurboModule by extending the abstract class codegen generates for its spec (`NativeClipboardSpec`), a Fabric
//! component by implementing its generated `<Name>ManagerInterface`, a legacy module by extending
//! `ReactContextBaseJavaModule` (its methods marked `@ReactMethod`) and a legacy view manager by extending
//! `SimpleViewManager` or `ViewGroupManager` (its props marked `@ReactProp`). A `ReactPackage`, `BaseReactPackage` or
//! `TurboReactPackage` registers the modules and view managers it constructs.

use crate::lex::{Lines, close, depths, literal, strip};
use regex::Regex;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::LazyLock;

/// One function a class declares.
#[derive(Clone, Debug)]
pub struct Function {
    pub name: String,
    /// Its declaration, from its name to its parameter list's end, whitespace squashed.
    pub declaration: String,
    pub line: usize,
    /// `@ReactMethod`.
    pub react_method: bool,
    /// The prop `@ReactProp(name = "…")` sets.
    pub react_prop: Option<String>,
}

#[derive(Clone, Debug, Default)]
pub struct Class {
    pub name: String,
    pub path: String,
    pub line: usize,
    pub language: &'static str,
    /// Its supertypes' simple names, generic arguments dropped.
    pub supertypes: Vec<String>,
    /// The name `@ReactModule(name = …)` or `getName()` gives it, as written (a literal's text, else the expression).
    pub name_expression: Option<String>,
    pub functions: Vec<Function>,
    /// The module events it emits (`emitOnChange(`), by name.
    pub emits: BTreeSet<String>,
    /// The classes it constructs or names (`Foo(`, `Foo::class`, `Foo.class`), when it is a package.
    pub references: BTreeSet<String>,
}

impl Class {
    pub fn has(&self, name: &str) -> bool {
        self.functions.iter().any(|function| function.name == name)
    }

    pub fn function(&self, name: &str) -> Option<&Function> {
        self.functions.iter().find(|function| function.name == name)
    }

    /// The spec it extends: `NativeClipboard` for `NativeClipboardSpec`.
    pub fn spec(&self) -> Option<&str> {
        self.supertypes.iter().find_map(|supertype| {
            supertype
                .strip_suffix("Spec")
                .filter(|haste| haste.starts_with("Native") && haste.len() > "Native".len())
        })
    }

    /// The component whose generated interface it implements: `Ring` for `RingManagerInterface`.
    pub fn component(&self) -> Option<&str> {
        self.supertypes
            .iter()
            .find_map(|supertype| supertype.strip_suffix("ManagerInterface").filter(|name| !name.is_empty()))
    }

    pub fn is_legacy_module(&self) -> bool {
        self.spec().is_none() && self.supertypes.iter().any(|s| LEGACY_MODULE_BASES.contains(&s.as_str()))
    }

    pub fn is_view_manager(&self) -> bool {
        self.supertypes.iter().any(|s| VIEW_MANAGER_BASES.contains(&s.as_str()))
    }

    pub fn is_package(&self) -> bool {
        self.supertypes.iter().any(|s| PACKAGE_BASES.contains(&s.as_str()))
    }
}

const LEGACY_MODULE_BASES: [&str; 2] = ["ReactContextBaseJavaModule", "BaseJavaModule"];
const VIEW_MANAGER_BASES: [&str; 5] = [
    "SimpleViewManager",
    "ViewGroupManager",
    "BaseViewManager",
    "ReactViewManager",
    "ReactClippingViewManager",
];
const PACKAGE_BASES: [&str; 3] = ["ReactPackage", "BaseReactPackage", "TurboReactPackage"];

#[derive(Debug, Default)]
pub struct Android {
    pub classes: Vec<Class>,
    /// String constants (`const val NAME = "Clipboard"`, `static final String NAME = "Clipboard";`) by their class and
    /// name, and by name alone for the file's own references.
    pub constants: BTreeMap<(String, String), String>,
    /// Every `"top…"` and `"on…"` string literal, as the event name it registers (`topComplete` → `onComplete`).
    pub event_names: BTreeSet<String>,
    pub present: bool,
}

static CLASS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(?:class|object)\s+([A-Za-z_]\w*)").unwrap());
static KOTLIN_CONSTANT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"\bconst\s+val\s+(\w+)\s*(?::\s*String\s*)?=\s*("[^"]*")"#).unwrap());
static JAVA_CONSTANT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"\bstatic\s+final\s+String\s+(\w+)\s*=\s*("[^"]*")"#).unwrap());
static REACT_MODULE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"@ReactModule\s*\(\s*name\s*=\s*([^,)]+)").unwrap());
static KOTLIN_FUNCTION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\bfun\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)\s*\(").unwrap());
static JAVA_METHOD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"([\w<>\[\],.?]+)\s+([A-Za-z_]\w*)\s*\(").unwrap());
static GET_NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"getName\s*\(\s*\)\s*(?::\s*String\s*)?(?:=\s*([^\n;]+)|\{\s*return\s+([^;\n}]+))").unwrap());
static REACT_PROP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"@ReactProp\s*\(\s*name\s*=\s*("[^"]*")"#).unwrap());
static EMIT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\bemit(On[A-Z]\w*)\s*\(").unwrap());
static REFERENCE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b([A-Z]\w*)\s*(?:\(|::class|\.class\b)").unwrap());
static EVENT_NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#""(top|on)([A-Z]\w*)""#).unwrap());

/// Words a Java method pattern can take for a type that aren't one.
const NOT_TYPES: [&str; 6] = ["new", "return", "throw", "else", "case", "="];

fn language(path: &str) -> &'static str {
    if path.ends_with(".kt") { "Kotlin" } else { "Java" }
}

pub fn source(path: &str) -> bool {
    path.ends_with(".kt") || path.ends_with(".java")
}

/// The simple names of a class header's supertypes: Kotlin's after `:`, Java's after `extends` and `implements`.
fn supertypes(header: &str, kotlin: bool) -> Vec<String> {
    let list = if kotlin {
        // After the primary constructor's parameters, if any: the `:` at the header's top level.
        let depth = depths(header);
        match header.char_indices().find(|(at, c)| *c == ':' && depth[*at] == 0) {
            Some((at, _)) => header[at + 1..].to_owned(),
            None => return Vec::new(),
        }
    } else {
        header.replace("implements", ",").split_once("extends").map_or_else(
            || header.split_once(',').map(|(_, rest)| rest.to_owned()).unwrap_or_default(),
            |(_, rest)| rest.to_owned(),
        )
    };
    let depth = depths(&list);
    let mut names = Vec::new();
    let mut current = String::new();
    for (at, c) in list.char_indices() {
        if depth[at] > 0 || c == '<' || c == '(' || c == '>' || c == ')' {
            continue;
        }
        if c == ',' {
            names.push(std::mem::take(&mut current));
        } else {
            current.push(c);
        }
    }
    names.push(current);
    names
        .iter()
        .filter_map(|name| {
            name.split_whitespace()
                .last()
                .map(|name| name.rsplit('.').next().unwrap_or(name).to_owned())
        })
        .filter(|name| !name.is_empty() && name.chars().next().is_some_and(char::is_alphabetic))
        .collect()
}

/// The annotations written before the declaration at `at`: on its line before it, and the lines above that start with
/// `@` (or continue an annotation's arguments).
fn annotations(text: &str, at: usize) -> String {
    let line_start = text[..at].rfind('\n').map_or(0, |n| n + 1);
    let mut collected = vec![&text[line_start..at]];
    let mut balance = 0i64;
    for line in text[..line_start].lines().rev() {
        let trimmed = line.trim();
        balance += trimmed.matches(')').count() as i64 - trimmed.matches('(').count() as i64;
        if trimmed.starts_with('@') || balance > 0 {
            collected.push(line);
            if balance <= 0 && trimmed.starts_with('@') {
                continue;
            }
        } else {
            break;
        }
    }
    collected.reverse();
    collected.join("\n")
}

impl Android {
    pub fn read(&mut self, path: &str, source: &str) {
        self.present = true;
        let text = strip(source);
        let lines = Lines::new(&text);
        let kotlin = path.ends_with(".kt");
        for event in EVENT_NAME.captures_iter(&text) {
            self.event_names.insert(format!("on{}", &event[2]));
        }
        let mut file_constants = BTreeMap::new();
        for constant in KOTLIN_CONSTANT.captures_iter(&text).chain(JAVA_CONSTANT.captures_iter(&text)) {
            if let Some(value) = literal(&constant[2]) {
                file_constants.insert(constant[1].to_owned(), (constant.get(0).map_or(0, |m| m.start()), value.to_owned()));
            }
        }
        let mut classes = Vec::new();
        for class in CLASS.captures_iter(&text) {
            let Some(whole) = class.get(0) else { continue };
            // The header runs to the body's `{` at the top level; a class without a body has no members.
            let depth = depths(&text[whole.end()..]);
            let open = text[whole.end()..]
                .char_indices()
                .find(|(at, c)| {
                    depth[*at] == 0 && matches!(c, '{' | '\n') && (*c == '{' || !kotlin_continues(&text[whole.end()..whole.end() + at]))
                })
                .map(|(at, c)| (whole.end() + at, c));
            let Some((open, '{')) = open else { continue };
            let Some(end) = close(&text, open) else { continue };
            let header = &text[whole.end()..open];
            let name = class[1].to_owned();
            let mut found = Class {
                name: name.clone(),
                path: path.to_owned(),
                line: lines.at(whole.start()),
                language: language(path),
                supertypes: supertypes(header, kotlin),
                ..Class::default()
            };
            let prefix = annotations(&text, whole.start());
            found.name_expression = REACT_MODULE.captures(&prefix).map(|c| c[1].trim().to_owned());
            self.members(&mut found, &text, open, end, kotlin, &lines);
            classes.push((found, open, end));
        }
        // A constant belongs to the innermost class whose body holds it (a companion object's to its class).
        for (name, (at, value)) in &file_constants {
            let owner = classes
                .iter()
                .filter(|(class, open, end)| *open < *at && *at < *end && !class.name.is_empty())
                .min_by_key(|(_, open, end)| end - open)
                .map(|(class, _, _)| class.name.clone());
            let owner = owner.map(|owner| outer(&classes, &owner));
            if let Some(owner) = owner {
                self.constants.insert((owner, name.clone()), value.clone());
            }
            self.constants.insert((path.to_owned(), name.clone()), value.clone());
        }
        self.classes.extend(
            classes
                .into_iter()
                .map(|(class, _, _)| class)
                .filter(|class| class.name != "Companion"),
        );
    }

    fn members(&self, class: &mut Class, text: &str, open: usize, end: usize, kotlin: bool, lines: &Lines) {
        let body = &text[open + 1..end];
        let depth = crate::lex::braces(body);
        let offset = open + 1;
        let pattern: &Regex = if kotlin { &KOTLIN_FUNCTION } else { &JAVA_METHOD };
        for function in pattern.captures_iter(body) {
            let Some(name) = function.get(if kotlin { 1 } else { 2 }) else {
                continue;
            };
            if depth[name.start()] != 0 && !(kotlin && depth[name.start()] == 1 && in_companion(body, name.start())) {
                continue;
            }
            if !kotlin && NOT_TYPES.contains(&&function[1]) {
                continue;
            }
            let Some(parameters_end) = close(body, function.get(0).map_or(0, |m| m.end()) - 1) else {
                continue;
            };
            let start = function.get(0).map_or(0, |m| m.start());
            let prefix = annotations(text, offset + start);
            let declaration = crate::lex::squash(&body[name.start()..=parameters_end]);
            class.functions.push(Function {
                name: name.as_str().to_owned(),
                declaration,
                line: lines.at(offset + name.start()),
                react_method: prefix.contains("@ReactMethod"),
                react_prop: REACT_PROP.captures(&prefix).and_then(|c| literal(&c[1]).map(str::to_owned)),
            });
        }
        if class.name_expression.is_none()
            && let Some(get_name) = GET_NAME.captures(body)
        {
            class.name_expression = get_name.get(1).or(get_name.get(2)).map(|m| m.as_str().trim().to_owned());
        }
        class.emits = EMIT.captures_iter(body).map(|c| crate::ios::lower_first(&c[1])).collect();
        class.references = REFERENCE.captures_iter(body).map(|c| c[1].to_owned()).collect();
    }

    /// The name `class` registers under: its `@ReactModule` or `getName()`, a literal or a constant resolved in its
    /// file or class (`NAME`, `ClipboardModule.NAME`); `None` when it names none or names one this can't resolve.
    pub fn module_name(&self, class: &Class) -> Option<String> {
        let expression = class.name_expression.as_deref()?;
        if let Some(text) = literal(expression) {
            return Some(text.to_owned());
        }
        let (owner, constant) = match expression.rsplit_once('.') {
            Some((owner, constant)) => (owner.rsplit('.').next().unwrap_or(owner), constant),
            None => (class.name.as_str(), expression),
        };
        self.constants
            .get(&(owner.to_owned(), constant.to_owned()))
            .or_else(|| self.constants.get(&(class.path.clone(), constant.to_owned())))
            .cloned()
    }

    /// The packages that construct or name `class`.
    pub fn registrations(&self, class: &str) -> Vec<&str> {
        self.classes
            .iter()
            .filter(|package| package.is_package() && package.references.contains(class))
            .map(|package| package.name.as_str())
            .collect()
    }
}

/// Whether a Kotlin header line continues past its end (a supertype list or constructor still open).
fn kotlin_continues(header: &str) -> bool {
    let trimmed = header.trim_end();
    trimmed.is_empty() || trimmed.ends_with(':') || trimmed.ends_with(',') || trimmed.ends_with('(')
}

/// Whether the offset `at` of a class body is directly inside its `companion object { … }`.
fn in_companion(body: &str, at: usize) -> bool {
    body[..at]
        .rfind("companion object")
        .is_some_and(|start| body[start..at].matches('{').count() == 1 && body[start..at].matches('}').count() == 0)
}

/// The outermost class enclosing the class named `name`: a companion object's constants belong to its class.
fn outer(classes: &[(Class, usize, usize)], name: &str) -> String {
    let Some((_, open, end)) = classes.iter().find(|(class, _, _)| class.name == name) else {
        return name.to_owned();
    };
    classes
        .iter()
        .filter(|(_, o, e)| o < open && end < e)
        .min_by_key(|(_, o, e)| e - o)
        .map_or_else(|| name.to_owned(), |(class, _, _)| class.name.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn supertypes_drop_generics_and_constructors() {
        assert_eq!(
            supertypes("(reactContext: ReactApplicationContext) : NativeClipboardSpec(reactContext)", true),
            ["NativeClipboardSpec"]
        );
        assert_eq!(
            supertypes(
                " : SimpleViewManager<RingView>(), com.facebook.react.viewmanagers.RingManagerInterface<RingView>",
                true
            ),
            ["SimpleViewManager", "RingManagerInterface"]
        );
        assert_eq!(
            supertypes(" extends ReactContextBaseJavaModule implements LifecycleEventListener", false),
            ["ReactContextBaseJavaModule", "LifecycleEventListener"]
        );
    }

    #[test]
    fn java_names_resolve_through_constants_and_methods_keep_annotations() {
        let mut android = Android::default();
        android.read(
            "Vault.java",
            concat!(
                "@ReactModule(name = VaultModule.NAME)\n",
                "public class VaultModule extends ReactContextBaseJavaModule {\n",
                "  public static final String NAME = \"Vault\";\n",
                "  private final Store store = new Store();\n",
                "\n",
                "  @ReactMethod(\n",
                "    isBlockingSynchronousMethod = true\n",
                "  )\n",
                "  public String read(String key) {\n",
                "    return store.get(key);\n",
                "  }\n",
                "\n",
                "  public void helper() {}\n",
                "}\n",
            ),
        );
        let class = &android.classes[0];
        assert!(class.is_legacy_module());
        assert_eq!(android.module_name(class).as_deref(), Some("Vault"));
        let read = class.function("read").unwrap();
        assert!(read.react_method);
        assert_eq!(read.declaration, "read(String key)");
        assert!(!class.function("helper").unwrap().react_method);
        assert!(class.function("Store").is_none());
    }
}
