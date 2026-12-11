//! Conditional compilation: `#if`, `#elif`, `#else` and `#endif`, and the `#define` and `#undef` that set symbols.
//!
//! A branch whose condition the known symbols decide is read when it is true and skipped when it is false, as the
//! compiler would. A symbol is known when the project defines it (`<DefineConstants>`) or the file `#define`s or
//! `#undef`s it; any other (`DEBUG`, a `dotnet new` template's `UsePostgreSQL`) may be either, so a branch it decides
//! is read as conditional code, with its condition: the `#if`'s, or for an `#elif` or `#else` the negation of each
//! branch before it, joined with its own.

use std::collections::BTreeSet;

/// A condition, simplified by the known symbols: true, false, or what it still depends on.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Condition {
    True,
    False,
    Depends(Node),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Node {
    Symbol(String),
    Not(Box<Node>),
    And(Vec<Node>),
    Or(Vec<Node>),
    /// `a == b` (`equal`) or `a != b`, between conditions at least one of which is unknown.
    Equals(Box<Condition>, Box<Condition>, bool),
}

impl Condition {
    pub(super) fn not(self) -> Self {
        match self {
            Self::True => Self::False,
            Self::False => Self::True,
            Self::Depends(Node::Not(inner)) => Self::Depends(*inner),
            Self::Depends(node) => Self::Depends(Node::Not(Box::new(node))),
        }
    }

    pub(super) fn and(conditions: Vec<Self>) -> Self {
        let mut nodes = Vec::new();
        for condition in conditions {
            match condition {
                Self::False => return Self::False,
                Self::True => {}
                Self::Depends(Node::And(inner)) => nodes.extend(inner),
                Self::Depends(node) => nodes.push(node),
            }
        }
        match nodes.len() {
            0 => Self::True,
            1 => Self::Depends(nodes.remove(0)),
            _ => Self::Depends(Node::And(nodes)),
        }
    }

    fn or(conditions: Vec<Self>) -> Self {
        let mut nodes = Vec::new();
        for condition in conditions {
            match condition {
                Self::True => return Self::True,
                Self::False => {}
                Self::Depends(Node::Or(inner)) => nodes.extend(inner),
                Self::Depends(node) => nodes.push(node),
            }
        }
        match nodes.len() {
            0 => Self::False,
            1 => Self::Depends(nodes.remove(0)),
            _ => Self::Depends(Node::Or(nodes)),
        }
    }

    fn equals(left: Self, right: Self, equal: bool) -> Self {
        match (&left, &right) {
            (Self::Depends(_), _) | (_, Self::Depends(_)) => Self::Depends(Node::Equals(Box::new(left), Box::new(right), equal)),
            _ => {
                if (left == right) == equal {
                    Self::True
                } else {
                    Self::False
                }
            }
        }
    }

    /// As C# writes it, binding at least as tightly as `precedence` (0 `||`, 1 `&&`, 2 `==`, 3 a unary or a symbol).
    fn text(&self, precedence: u8) -> String {
        match self {
            Self::True => "true".into(),
            Self::False => "false".into(),
            Self::Depends(node) => node.text(precedence),
        }
    }
}

impl Node {
    fn text(&self, precedence: u8) -> String {
        let (own, text) = match self {
            Self::Symbol(name) => (3, name.clone()),
            Self::Not(inner) => (3, format!("!{}", inner.text(3))),
            Self::And(nodes) => (1, nodes.iter().map(|node| node.text(2)).collect::<Vec<_>>().join(" && ")),
            Self::Or(nodes) => (0, nodes.iter().map(|node| node.text(1)).collect::<Vec<_>>().join(" || ")),
            Self::Equals(left, right, equal) => (
                2,
                format!("{} {} {}", left.text(3), if *equal { "==" } else { "!=" }, right.text(3)),
            ),
        };
        if own < precedence { format!("({text})") } else { text }
    }

    /// The condition as C# writes it on its own (`UsePostgreSQL`, `A || B`).
    pub(super) fn test(&self) -> String {
        self.text(0)
    }

    /// The conjuncts of a branch's condition, each as C# writes it as an operand of `&&`.
    pub(super) fn clauses(&self) -> Vec<String> {
        match self {
            Self::And(nodes) => nodes.iter().map(|node| node.text(2)).collect(),
            node => vec![node.text(2)],
        }
    }
}

/// The symbols a file's directives read: those the project defines, then each its own `#define` or `#undef` sets.
#[derive(Clone, Debug, Default)]
pub(crate) struct Symbols {
    pub defined: BTreeSet<String>,
    pub undefined: BTreeSet<String>,
}

impl Symbols {
    pub fn new(defined: impl IntoIterator<Item = String>) -> Self {
        Self {
            defined: defined.into_iter().collect(),
            undefined: BTreeSet::new(),
        }
    }

    fn symbol(&self, name: &str) -> Condition {
        match name {
            "true" => Condition::True,
            "false" => Condition::False,
            _ if self.defined.contains(name) => Condition::True,
            _ if self.undefined.contains(name) => Condition::False,
            _ => Condition::Depends(Node::Symbol(name.to_owned())),
        }
    }

    /// A directive's expression (`(UsePostgreSQL && !UseApiOnly)`), simplified; unknown when it can't be read.
    pub fn evaluate(&self, expression: &str) -> Condition {
        let tokens = tokens(expression);
        let mut parser = Parser {
            tokens: &tokens,
            at: 0,
            symbols: self,
        };
        match parser.or() {
            Some(condition) if parser.at == tokens.len() => condition,
            _ => Condition::Depends(Node::Symbol(expression.trim().to_owned())),
        }
    }
}

fn tokens(expression: &str) -> Vec<String> {
    let chars: Vec<char> = expression.chars().collect();
    let mut tokens = Vec::new();
    let mut index = 0;
    while index < chars.len() {
        let character = chars[index];
        if character == '/' && chars.get(index + 1) == Some(&'/') {
            break;
        }
        if character.is_whitespace() {
            index += 1;
        } else if character.is_alphanumeric() || character == '_' {
            let start = index;
            while index < chars.len() && (chars[index].is_alphanumeric() || chars[index] == '_') {
                index += 1;
            }
            tokens.push(chars[start..index].iter().collect());
        } else {
            let pair: String = chars[index..(index + 2).min(chars.len())].iter().collect();
            if ["&&", "||", "==", "!="].contains(&pair.as_str()) {
                tokens.push(pair);
                index += 2;
            } else {
                tokens.push(character.to_string());
                index += 1;
            }
        }
    }
    tokens
}

struct Parser<'a> {
    tokens: &'a [String],
    at: usize,
    symbols: &'a Symbols,
}

impl Parser<'_> {
    fn eat(&mut self, token: &str) -> bool {
        let found = self.tokens.get(self.at).is_some_and(|next| next == token);
        self.at += usize::from(found);
        found
    }

    fn or(&mut self) -> Option<Condition> {
        let mut terms = vec![self.and()?];
        while self.eat("||") {
            terms.push(self.and()?);
        }
        Some(Condition::or(terms))
    }

    fn and(&mut self) -> Option<Condition> {
        let mut terms = vec![self.equality()?];
        while self.eat("&&") {
            terms.push(self.equality()?);
        }
        Some(Condition::and(terms))
    }

    fn equality(&mut self) -> Option<Condition> {
        let mut left = self.unary()?;
        loop {
            let equal = if self.eat("==") {
                true
            } else if self.eat("!=") {
                false
            } else {
                return Some(left);
            };
            left = Condition::equals(left, self.unary()?, equal);
        }
    }

    fn unary(&mut self) -> Option<Condition> {
        if self.eat("!") {
            return Some(self.unary()?.not());
        }
        if self.eat("(") {
            let inner = self.or()?;
            return self.eat(")").then_some(inner);
        }
        let token = self.tokens.get(self.at)?;
        if !token.starts_with(|character: char| character.is_alphanumeric() || character == '_') {
            return None;
        }
        self.at += 1;
        Some(self.symbols.symbol(token))
    }
}
