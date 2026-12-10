//! C++ sources: pure C++ TurboModules, classes deriving from the base codegen generates for a spec
//! (`class NativeTextMetrics : public NativeTextMetricsCxxSpec<NativeTextMetrics>`), with the methods they declare
//! or define taking the JS runtime first (`double measureWidth(jsi::Runtime &rt, …)`).

use crate::lex::{Lines, braces, close, strip};
use regex::Regex;
use std::collections::BTreeMap;
use std::sync::LazyLock;

#[derive(Clone, Debug)]
pub struct Class {
    pub name: String,
    /// The spec it implements, by codegen's name for it (`NativeTextMetrics`).
    pub spec: String,
    pub path: String,
    pub line: usize,
    /// Its methods by name, with the line each is first declared or defined on.
    pub methods: BTreeMap<String, usize>,
}

#[derive(Debug, Default)]
pub struct Cpp {
    pub classes: Vec<Class>,
    /// Methods defined outside their class (`double NativeTextMetrics::lineCount(jsi::Runtime &rt, …)`): class,
    /// method and line. A `.cpp` file can be read before the header declaring its class, so they are joined last.
    definitions: Vec<(String, String, usize)>,
}

static CLASS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b(?:class|struct)\s+(\w+)\s*(?:final\s*)?:\s*public\s+(?:[\w:]*::)?(Native\w+)CxxSpec\s*<").unwrap());
static METHOD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(\w+)\s*\(\s*(?:const\s+)?(?:facebook::)?jsi::Runtime\s*&").unwrap());
static DEFINITION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b(\w+)::(\w+)\s*\(\s*(?:const\s+)?(?:facebook::)?jsi::Runtime\s*&").unwrap());

pub fn source(path: &str) -> bool {
    [".h", ".hpp", ".cpp", ".cc", ".mm"]
        .iter()
        .any(|extension| path.ends_with(extension))
}

impl Cpp {
    pub fn read(&mut self, path: &str, source: &str) {
        if !source.contains("CxxSpec") && !source.contains("jsi::Runtime") {
            return;
        }
        let text = strip(source);
        let lines = Lines::new(&text);
        for class in CLASS.captures_iter(&text) {
            let Some(whole) = class.get(0) else { continue };
            let Some(open) = text[whole.end()..].find('{').map(|at| whole.end() + at) else {
                continue;
            };
            let end = close(&text, open).unwrap_or(text.len());
            let body = &text[open + 1..end];
            let depth = braces(body);
            let methods = METHOD
                .captures_iter(body)
                .filter_map(|method| {
                    let name = method.get(1)?;
                    (depth[name.start()] == 0).then(|| (name.as_str().to_owned(), lines.at(open + 1 + name.start())))
                })
                .collect();
            self.classes.push(Class {
                name: class[1].to_owned(),
                spec: class[2].to_owned(),
                path: path.to_owned(),
                line: lines.at(whole.start()),
                methods,
            });
        }
        self.definitions.extend(
            DEFINITION
                .captures_iter(&text)
                .map(|d| (d[1].to_owned(), d[2].to_owned(), lines.at(d.get(0).map_or(0, |m| m.start())))),
        );
    }

    /// Joins the methods defined outside their classes to them, once every source is read.
    pub fn finish(&mut self) {
        for (class, method, line) in std::mem::take(&mut self.definitions) {
            if let Some(found) = self.classes.iter_mut().find(|found| found.name == class) {
                found.methods.entry(method).or_insert(line);
            }
        }
    }
}
