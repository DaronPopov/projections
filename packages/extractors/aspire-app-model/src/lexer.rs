//! A tolerant C# lexer: enough of the language to read an AppHost's fluent
//! calls. Comments, preprocessor lines and `#:` file-based app directives are
//! skipped, and so is a conditional branch (`#if`, `#elif`, `#else`) the known
//! symbols rule out; the lines of one they don't decide are kept with its
//! condition (`directives`). Strings keep their text when it is a constant (regular, verbatim,
//! raw, or interpolated without holes); anything else is an identifier, a
//! number or punctuation. It never fails: an unterminated string or comment
//! ends at the end of the file.

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Kind {
    Ident,
    /// A string literal: its value when constant, `None` when interpolated with holes.
    Str(Option<String>),
    Number,
    Char,
    Punct,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Token {
    pub kind: Kind,
    /// The source text (for a string, as written).
    pub text: String,
    pub line: usize,
}

impl Token {
    pub fn is(&self, punct: &str) -> bool {
        self.kind == Kind::Punct && self.text == punct
    }

    pub fn ident(&self) -> Option<&str> {
        (self.kind == Kind::Ident).then_some(self.text.as_str())
    }

    pub fn keyword(&self, word: &str) -> bool {
        self.kind == Kind::Ident && self.text == word
    }
}

mod directives;
mod preprocessor;
mod strings;
mod words;

pub(crate) use directives::Symbols;
use preprocessor::Preprocessor;
use strings::string;

/// A file's tokens, and the conditions its lines are read under.
pub(crate) struct Lexed {
    pub tokens: Vec<Token>,
    pub conditions: Conditions,
}

/// The conditions of the branches enclosing each line that the known symbols don't decide, from the line of each
/// directive that changes them, and those branches.
#[derive(Debug, Default)]
pub(crate) struct Conditions {
    regions: Vec<(usize, Region)>,
    exhaustive: std::collections::BTreeMap<usize, usize>,
}

#[derive(Debug, Default, PartialEq)]
struct Region {
    clauses: Vec<String>,
    tests: Vec<String>,
    branches: Vec<(usize, usize)>,
}

impl Conditions {
    fn region(&self, line: usize) -> Option<&Region> {
        let after = self.regions.partition_point(|(from, _)| *from <= line);
        after.checked_sub(1).map(|at| &self.regions[at].1)
    }

    /// The conditions `line` is read under, outermost first; none when it is unconditional.
    pub fn at(&self, line: usize) -> &[String] {
        self.region(line).map_or(&[], |region| region.clauses.as_slice())
    }

    /// The own tests of the undecided branches enclosing `line`, outermost first (see `Preprocessor::tests`).
    pub fn tests(&self, line: usize) -> &[String] {
        self.region(line).map_or(&[], |region| region.tests.as_slice())
    }

    /// The undecided branches enclosing `line`, outermost first: each `#if` group's ID and the branch's index in it.
    pub fn branches(&self, line: usize) -> &[(usize, usize)] {
        self.region(line).map_or(&[], |region| region.branches.as_slice())
    }

    /// Whether one of a group's undecided branches is certain to be read (it has an `#else`), and every one that may
    /// be is among the `visited` many read.
    pub fn exhaustive(&self, group: usize, visited: usize) -> bool {
        self.exhaustive.get(&group).is_some_and(|feasible| *feasible <= visited)
    }
}

/// A file's tokens, reading every branch of its conditional directives.
pub(crate) fn lex(source: &str) -> Vec<Token> {
    lex_with(source, &Symbols::default()).tokens
}

/// A file's tokens, without the conditional branches `symbols` rule out.
pub(crate) fn lex_with(source: &str, symbols: &Symbols) -> Lexed {
    let mut preprocessor = Preprocessor::new(symbols);
    let mut conditions = Vec::new();
    let chars: Vec<char> = source.chars().collect();
    let mut tokens = Vec::new();
    let mut index = 0;
    let mut line = 1;
    // Whether only whitespace precedes `index` on its line, where `#` starts a directive.
    let mut line_start = true;
    while index < chars.len() {
        let character = chars[index];
        if character == '\n' {
            line += 1;
            index += 1;
            line_start = true;
            continue;
        }
        if character.is_whitespace() {
            index += 1;
            continue;
        }
        if character == '#' && line_start {
            let end = words::line_end(&chars, index);
            let directive: String = chars[index..end].iter().collect();
            preprocessor.directive(&directive);
            index = end;
            let region = Region {
                clauses: preprocessor.clauses(),
                tests: preprocessor.tests(),
                branches: preprocessor.branches(),
            };
            if conditions.last().is_none_or(|(_, last): &(usize, Region)| *last != region) {
                conditions.push((line, region));
            }
            // A branch that isn't read: its lines up to the next directive are skipped unread, as the compiler does.
            while !preprocessor.live() && index < chars.len() {
                let next = index + 1;
                let start = (next..chars.len())
                    .find(|at| !matches!(chars[*at], ' ' | '\t' | '\r'))
                    .unwrap_or(chars.len());
                if chars.get(start) == Some(&'#') {
                    break;
                }
                line += 1;
                index = words::line_end(&chars, next.min(chars.len()));
            }
            continue;
        }
        line_start = false;
        if let Some((end, lines)) = words::comment(&chars, index) {
            index = end;
            line += lines;
            continue;
        }
        let start = index;
        let start_line = line;
        let (kind, text, end) = match words::string_prefix(&chars, index) {
            Some((quote, interpolated, verbatim)) => {
                let (value, end, lines) = string(&chars, quote, interpolated, verbatim);
                line += lines;
                (Kind::Str(value), chars[start..end].iter().collect(), end)
            }
            None => words::word(&chars, index),
        };
        index = end;
        tokens.push(Token {
            kind,
            text,
            line: start_line,
        });
    }
    Lexed {
        tokens,
        conditions: Conditions {
            regions: conditions,
            exhaustive: preprocessor.exhaustive,
        },
    }
}
