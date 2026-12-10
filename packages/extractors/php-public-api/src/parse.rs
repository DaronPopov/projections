//! Reads the declarations of one PHP file from its tokens: namespaces, classes, interfaces, traits and enums with
//! their members, functions and namespace constants. Bodies are skipped, balanced, without being read; a declaration
//! inside a control block (`if (! function_exists('collect')) { function collect() … }`) is read as the file's own.

mod model;

pub use model::*;

use crate::lex::{Kind, Token};
use crate::print::{expression, type_text};
use anyhow::{Result, anyhow, bail};

struct Parser<'a> {
    tokens: &'a [Token],
    i: usize,
    namespace: String,
    found: Vec<Declaration>,
}

/// Symbols that open a bracketed group, and the symbols that close one.
const OPENERS: [&str; 4] = ["(", "[", "{", "#["];
const CLOSERS: [&str; 3] = [")", "]", "}"];

/// Control structures whose parenthesized condition comes before their block.
const CONDITIONED: [&str; 8] = ["if", "elseif", "while", "for", "foreach", "switch", "catch", "declare"];

/// Control structures whose block follows their keyword.
const UNCONDITIONED: [&str; 4] = ["else", "try", "finally", "do"];

/// The keywords that end an alternative-syntax block (`endif;`).
const ENDINGS: [&str; 6] = ["endif", "endwhile", "endfor", "endforeach", "endswitch", "enddeclare"];

impl<'a> Parser<'a> {
    fn peek(&self, offset: usize) -> Option<&'a Token> {
        self.tokens.get(self.i + offset)
    }

    fn at(&self, text: &str) -> bool {
        self.peek(0).is_some_and(|token| token.is(text))
    }

    fn line(&self) -> usize {
        self.peek(0).or(self.tokens.last()).map_or(1, |token| token.line)
    }

    fn error(&self, message: &str) -> anyhow::Error {
        anyhow!("line {}: {message}", self.line())
    }

    fn eat(&mut self, text: &str) -> bool {
        let found = self.at(text);
        if found {
            self.i += 1;
        }
        found
    }

    fn expect(&mut self, text: &str) -> Result<()> {
        if self.eat(text) {
            return Ok(());
        }
        let found = self
            .peek(0)
            .map_or_else(|| "the end of the file".to_owned(), |token| format!("`{}`", token.text));
        Err(self.error(&format!("expected `{text}`, found {found}")))
    }

    fn name(&mut self) -> Result<&'a Token> {
        match self.peek(0) {
            Some(token) if token.kind == Kind::Name => {
                self.i += 1;
                Ok(token)
            }
            _ => Err(self.error("expected a name")),
        }
    }

    /// The tokens up to the first of `stops` outside brackets, which is left unread; brackets are read through
    /// balanced. Fails at the end of the file.
    fn until(&mut self, stops: &[&str]) -> Result<&'a [Token]> {
        let start = self.i;
        let mut depth = 0usize;
        loop {
            let Some(token) = self.peek(0) else {
                return Err(anyhow!(
                    "line {}: a declaration or statement is never ended",
                    self.tokens[start.min(self.tokens.len() - 1)].line
                ));
            };
            if depth == 0 && stops.iter().any(|stop| token.is(stop)) {
                return Ok(&self.tokens[start..self.i]);
            }
            if token.kind == Kind::Symbol && OPENERS.contains(&token.text.as_str()) {
                depth += 1;
            } else if token.kind == Kind::Symbol && CLOSERS.contains(&token.text.as_str()) {
                if depth == 0 {
                    return Err(self.error(&format!("unexpected `{}`", token.text)));
                }
                depth -= 1;
            }
            self.i += 1;
        }
    }

    /// A bracketed group from its opener past its closer; its inner tokens.
    fn group(&mut self) -> Result<&'a [Token]> {
        let opener = self.peek(0).ok_or_else(|| self.error("expected a bracket"))?;
        let closer = match opener.text.as_str() {
            "(" => ")",
            "[" | "#[" => "]",
            "{" => "}",
            _ => return Err(self.error("expected a bracket")),
        };
        self.i += 1;
        let inner = self.until(&[closer])?;
        self.i += 1;
        Ok(inner)
    }

    /// The doc comment on the tokens from `start` to the current one: the last, nearest the declaration.
    fn doc(&self, start: usize) -> Doc {
        let end = (self.i + 1).min(self.tokens.len());
        Doc::read(self.tokens[start..end].iter().rev().find_map(|token| token.doc.as_deref()))
    }

    /// The attribute groups at the current token (`#[A, B(1)]`), each attribute written alone (`#[A]`, `#[B(1)]`).
    fn attributes(&mut self) -> Result<Vec<String>> {
        let mut found = Vec::new();
        while self.at("#[") {
            let inner = self.group()?;
            found.extend(
                split(inner)
                    .into_iter()
                    .filter(|part| !part.is_empty())
                    .map(|part| format!("#[{}]", expression(part))),
            );
        }
        Ok(found)
    }

    fn statements(&mut self, block: bool) -> Result<()> {
        loop {
            match self.peek(0) {
                None if block => return Err(self.error("a block is never closed")),
                None => return Ok(()),
                Some(token) if token.is("}") => {
                    if !block {
                        return Err(self.error("unexpected `}`"));
                    }
                    self.i += 1;
                    return Ok(());
                }
                Some(_) => self.statement()?,
            }
        }
    }

    fn statement(&mut self) -> Result<()> {
        let start = self.i;
        let attributes = self.attributes()?;
        let mut modifiers = Modifiers::default();
        while self.class_modifier(&mut modifiers) {}
        let Some(token) = self.peek(0) else {
            return Err(self.error("attributes or modifiers declare nothing"));
        };
        let next = self.peek(1);
        let declares_class = ["class", "interface", "trait"].iter().any(|keyword| token.is(keyword))
            || (token.is("enum") && next.is_some_and(|next| next.kind == Kind::Name));
        if declares_class && next.is_some_and(|next| next.kind == Kind::Name) {
            return self.class_like(start, attributes, modifiers);
        }
        let named_function = next.is_some_and(|next| next.kind == Kind::Name)
            || (next.is_some_and(|next| next.is("&")) && self.peek(2).is_some_and(|after| after.kind == Kind::Name));
        if token.is("function") && named_function {
            return self.function(start, attributes);
        }
        if token.is("namespace") && next.is_some_and(|next| next.kind == Kind::Name || next.is("{")) {
            return self.namespace();
        }
        if token.is("const") {
            return self.namespace_constants(start, attributes);
        }
        self.control_or_expression()
    }

    fn class_modifier(&mut self, modifiers: &mut Modifiers) -> bool {
        // `readonly` only modifies a class it comes before; `readonly function` is a call to a function so named.
        let applies = |offset: usize| {
            self.peek(offset)
                .is_some_and(|token| ["class", "abstract", "final", "readonly"].iter().any(|keyword| token.is(keyword)))
        };
        if self.at("abstract") && applies(1) {
            modifiers.abstract_ = true;
        } else if self.at("final") && applies(1) {
            modifiers.final_ = true;
        } else if self.at("readonly") && applies(1) {
            modifiers.readonly = true;
        } else {
            return false;
        }
        self.i += 1;
        true
    }

    fn namespace(&mut self) -> Result<()> {
        self.i += 1;
        let name = if self.peek(0).is_some_and(|token| token.kind == Kind::Name) {
            self.name()?.text.trim_start_matches('\\').to_owned()
        } else {
            String::new()
        };
        if self.eat(";") {
            self.namespace = name;
            return Ok(());
        }
        self.expect("{")?;
        self.namespace = name;
        self.statements(true)?;
        self.namespace = String::new();
        Ok(())
    }

    fn control_or_expression(&mut self) -> Result<()> {
        if CONDITIONED.iter().any(|keyword| self.at(keyword)) {
            self.i += 1;
            if self.at("(") {
                self.group()?;
            }
            return self.body();
        }
        if UNCONDITIONED.iter().any(|keyword| self.at(keyword)) {
            self.i += 1;
            return self.body();
        }
        if self.eat("{") {
            return self.statements(true);
        }
        if ENDINGS.iter().any(|keyword| self.at(keyword)) {
            self.i += 1;
            self.eat(";");
            return Ok(());
        }
        // Anything else is an expression or a statement this extractor doesn't read (`use`, `return`, `echo`).
        self.until(&[";", "}"])?;
        self.eat(";");
        Ok(())
    }

    /// A control structure's body: a block read as statements, the `:` of the alternative syntax, or nothing (a
    /// single statement follows and is read on its own).
    fn body(&mut self) -> Result<()> {
        if self.eat("{") {
            return self.statements(true);
        }
        self.eat(":");
        self.eat(";");
        Ok(())
    }

    fn declared(&self, start: usize, name: &Token, attributes: Vec<String>) -> Declared {
        Declared {
            name: name.text.clone(),
            line: name.line,
            doc: self.doc(start),
            attributes,
        }
    }

    fn push(&mut self, item: Item) {
        self.found.push(Declaration {
            namespace: self.namespace.clone(),
            item,
        });
    }

    fn class_like(&mut self, start: usize, attributes: Vec<String>, modifiers: Modifiers) -> Result<()> {
        let keyword = self.name()?;
        let kind = ClassKind::named(&keyword.text.to_ascii_lowercase()).ok_or_else(|| self.error("expected a class"))?;
        let name = self.name()?;
        let declared = self.declared(start, name, attributes);
        let mut class = ClassLike {
            declared,
            kind,
            modifiers,
            ..ClassLike::default()
        };
        if kind == ClassKind::Enum && self.eat(":") {
            class.backing = Some(type_text(self.until(&["implements", "{"])?));
        }
        if self.eat("extends") {
            class.extends = names(self.until(&["implements", "{"])?);
        }
        if self.eat("implements") {
            class.implements = names(self.until(&["{"])?);
        }
        self.expect("{")?;
        self.class_body(&mut class)?;
        self.push(Item::Class(class));
        Ok(())
    }

    fn class_body(&mut self, class: &mut ClassLike) -> Result<()> {
        loop {
            let start = self.i;
            let attributes = self.attributes()?;
            if self.eat("}") {
                return Ok(());
            }
            if self.peek(0).is_none() {
                return Err(self.error(&format!("the body of {} is never closed", class.declared.name)));
            }
            if self.eat("use") {
                class.traits.extend(names(self.until(&[";", "{"])?));
                if self.at("{") {
                    self.group()?;
                } else {
                    self.expect(";")?;
                }
                continue;
            }
            if self.at("case") && self.peek(1).is_some_and(|token| token.kind == Kind::Name) {
                self.i += 1;
                let name = self.name()?;
                let declared = self.declared(start, name, attributes);
                let value = if self.eat("=") {
                    Some(expression(self.until(&[";"])?))
                } else {
                    None
                };
                self.expect(";")?;
                class.members.push(Member::Case(Case { declared, value }));
                continue;
            }
            let modifiers = self.member_modifiers();
            if self.eat("const") {
                let line = self.line();
                // A type before the first name types every constant declared with it (`const string A = 'a', B = 'b'`).
                let mut shared_type = None;
                for part in split(self.until(&[";"])?) {
                    let at = part
                        .iter()
                        .position(|token| token.is("="))
                        .ok_or_else(|| anyhow!("line {line}: a constant has no value"))?;
                    let (name, written_type) = part[..at]
                        .split_last()
                        .ok_or_else(|| anyhow!("line {line}: a constant has no name"))?;
                    if !written_type.is_empty() {
                        shared_type = Some(type_text(written_type));
                    }
                    let declared = self.declared(start, name, attributes.clone());
                    class.members.push(Member::Constant(Constant {
                        declared,
                        modifiers,
                        written_type: shared_type.clone(),
                        value: expression(&part[at + 1..]),
                    }));
                }
                self.expect(";")?;
                continue;
            }
            if self.eat("function") {
                let by_reference = self.eat("&");
                let name = self.name()?;
                let declared = self.declared(start, name, attributes);
                let callable = self.callable(by_reference)?;
                let body = self.at("{");
                if body {
                    self.group()?;
                } else {
                    self.expect(";")?;
                }
                class.members.push(Member::Method(Method {
                    declared,
                    modifiers,
                    callable,
                    body,
                }));
                continue;
            }
            self.properties(start, attributes, modifiers, class)?;
        }
    }

    /// One or more properties declared together (`public int $a = 1, $b;`), or one with hooks.
    fn properties(&mut self, start: usize, attributes: Vec<String>, modifiers: Modifiers, class: &mut ClassLike) -> Result<()> {
        let type_start = self.i;
        while self
            .peek(0)
            .is_some_and(|token| token.kind != Kind::Variable && !token.is(";") && !token.is("}"))
        {
            self.i += 1;
        }
        let written_type = &self.tokens[type_start..self.i];
        loop {
            let Some(variable) = self.peek(0).filter(|token| token.kind == Kind::Variable) else {
                return Err(self.error("expected a property, method, constant or trait"));
            };
            self.i += 1;
            let declared = self.declared(start, variable, attributes.clone());
            let default = if self.eat("=") {
                Some(expression(self.until(&[",", ";", "{"])?))
            } else {
                None
            };
            let hooks = if self.at("{") { Some(self.hooks()?) } else { None };
            class.members.push(Member::Property(Property {
                declared,
                modifiers,
                written_type: (!written_type.is_empty()).then(|| type_text(written_type)),
                default,
                hooks,
                promoted: false,
            }));
            if self.eat(",") {
                continue;
            }
            if !self.peek(0).is_some_and(|token| token.kind == Kind::Variable) {
                self.eat(";");
                return Ok(());
            }
        }
    }

    /// The hooks a property declares (`{ get => …; set { … } }`), by name in order: `get`, `set`.
    fn hooks(&mut self) -> Result<Vec<String>> {
        let inner = self.group()?;
        let mut found = Vec::new();
        let mut depth = 0usize;
        let mut expects_hook = true;
        for token in inner {
            if token.kind == Kind::Symbol && OPENERS.contains(&token.text.as_str()) {
                depth += 1;
                continue;
            }
            if token.kind == Kind::Symbol && CLOSERS.contains(&token.text.as_str()) {
                depth = depth.saturating_sub(1);
                expects_hook = depth == 0;
                continue;
            }
            if depth > 0 {
                continue;
            }
            if token.is(";") {
                expects_hook = true;
            } else if expects_hook && (token.is("get") || token.is("set")) {
                found.push(token.text.to_ascii_lowercase());
                expects_hook = false;
            } else if !(token.is("final") || token.is("&")) {
                expects_hook = false;
            }
        }
        Ok(found)
    }

    fn member_modifiers(&mut self) -> Modifiers {
        let mut modifiers = Modifiers::default();
        loop {
            if let Some(visibility) = Visibility::named(self.peek(0)) {
                if self.peek(1).is_some_and(|token| token.is("("))
                    && self.peek(2).is_some_and(|token| token.is("set"))
                    && self.peek(3).is_some_and(|token| token.is(")"))
                {
                    modifiers.set = Some(visibility);
                    self.i += 4;
                    continue;
                }
                modifiers.visibility = Some(visibility);
            } else if self.at("static") {
                modifiers.static_ = true;
            } else if self.at("abstract") {
                modifiers.abstract_ = true;
            } else if self.at("final") {
                modifiers.final_ = true;
            } else if self.at("readonly") {
                modifiers.readonly = true;
            } else if self.at("var") {
                modifiers.visibility = Some(Visibility::Public);
            } else {
                return modifiers;
            }
            self.i += 1;
        }
    }

    /// A function's or method's parameters and return type, from its `(`.
    fn callable(&mut self, by_reference: bool) -> Result<Callable> {
        let inner = self.group()?;
        let mut parameters = Vec::new();
        for part in split(inner) {
            if !part.is_empty() {
                parameters.push(parameter(part)?);
            }
        }
        let returns = if self.eat(":") {
            Some(type_text(self.until(&["{", ";", "=>"])?))
        } else {
            None
        };
        Ok(Callable {
            by_reference,
            parameters,
            returns,
        })
    }

    fn function(&mut self, start: usize, attributes: Vec<String>) -> Result<()> {
        self.i += 1;
        let by_reference = self.eat("&");
        let name = self.name()?;
        let declared = self.declared(start, name, attributes);
        let callable = self.callable(by_reference)?;
        if self.at("{") {
            self.group()?;
        } else {
            self.expect(";")?;
        }
        self.push(Item::Function(Function { declared, callable }));
        Ok(())
    }

    fn namespace_constants(&mut self, start: usize, attributes: Vec<String>) -> Result<()> {
        self.i += 1;
        let line = self.line();
        for part in split(self.until(&[";"])?) {
            let at = part
                .iter()
                .position(|token| token.is("="))
                .ok_or_else(|| anyhow!("line {line}: a constant has no value"))?;
            let name = part
                .first()
                .filter(|_| at == 1)
                .ok_or_else(|| anyhow!("line {line}: a constant has no name"))?;
            let declared = self.declared(start, name, attributes.clone());
            self.push(Item::Constant(NamespaceConstant {
                declared,
                value: expression(&part[at + 1..]),
            }));
        }
        self.expect(";")
    }
}

/// `tokens` split at its commas outside brackets.
fn split(tokens: &[Token]) -> Vec<&[Token]> {
    let mut parts = Vec::new();
    let (mut depth, mut start) = (0usize, 0);
    for (index, token) in tokens.iter().enumerate() {
        if token.kind != Kind::Symbol {
            continue;
        }
        if OPENERS.contains(&token.text.as_str()) {
            depth += 1;
        } else if CLOSERS.contains(&token.text.as_str()) {
            depth = depth.saturating_sub(1);
        } else if depth == 0 && token.text == "," {
            parts.push(&tokens[start..index]);
            start = index + 1;
        }
    }
    parts.push(&tokens[start..]);
    parts
}

/// The names of a list (`extends A, \B\C`), as written.
fn names(tokens: &[Token]) -> Vec<String> {
    tokens
        .iter()
        .filter(|token| token.kind == Kind::Name)
        .map(|token| token.text.clone())
        .collect()
}

/// One parameter's tokens: attributes, promotion modifiers, type, `&`, `...`, the variable and its default.
fn parameter(tokens: &[Token]) -> Result<Parameter> {
    let mut parser = Parser {
        tokens,
        i: 0,
        namespace: String::new(),
        found: Vec::new(),
    };
    let attributes = parser.attributes()?;
    let modifiers = parser.member_modifiers();
    let promotion = (modifiers.visibility.is_some() || modifiers.readonly || modifiers.set.is_some()).then_some(modifiers);
    let type_start = parser.i;
    while let Some(token) = parser.peek(0) {
        let reference = token.is("&") && parser.peek(1).is_some_and(|next| next.kind == Kind::Variable || next.is("..."));
        if token.kind == Kind::Variable || token.is("...") || reference {
            break;
        }
        parser.i += 1;
    }
    let written_type = &tokens[type_start..parser.i];
    let by_reference = parser.eat("&");
    let variadic = parser.eat("...");
    let variable = match parser.peek(0) {
        Some(token) if token.kind == Kind::Variable => token,
        _ => bail!("line {}: a parameter has no name", tokens[0].line),
    };
    parser.i += 1;
    let default = if parser.eat("=") {
        Some(expression(&tokens[parser.i..]))
    } else {
        None
    };
    Ok(Parameter {
        name: variable.text.clone(),
        line: variable.line,
        written_type: (!written_type.is_empty()).then(|| type_text(written_type)),
        default,
        by_reference,
        variadic,
        attributes,
        promotion,
        doc: Doc::read(tokens.iter().rev().find_map(|token| token.doc.as_deref())),
    })
}

/// The declarations of a file's `tokens`, in order; an error, naming the line, for a file this parser can't read.
pub fn declarations(tokens: &[Token]) -> Result<Vec<Declaration>> {
    let mut parser = Parser {
        tokens,
        i: 0,
        namespace: String::new(),
        found: Vec::new(),
    };
    parser.statements(false)?;
    Ok(parser.found)
}

#[cfg(test)]
mod tests;
