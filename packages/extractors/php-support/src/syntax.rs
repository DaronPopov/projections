//! PHP statements and expressions, read from [`crate::lex`]'s tokens without running PHP.
//!
//! The reader knows PHP's statements (namespaces, imports, classes and their members, functions, control flow) and
//! its expressions with their precedence: literals, arrays, variables, names, calls (functions, methods, static
//! methods, `new`, anonymous classes), closures and arrow functions, property and constant access, and unary,
//! binary, ternary and assignment operators. It evaluates nothing. Each node keeps its line and byte span, so a
//! reader can quote what it didn't interpret. A statement it can't read becomes [`StmtKind::Unparsed`], spanning
//! to the statement's end, rather than failing the file; only a token the lexer can't read is an error.

use crate::lexer::{Kind, Token, lex};
use anyhow::Result;
use std::ops::Range;

#[derive(Clone, Debug)]
pub struct Expr {
    pub kind: ExprKind,
    pub line: usize,
    pub span: Range<usize>,
}

#[derive(Clone, Debug)]
pub enum ExprKind {
    String {
        value: String,
        interpolated: bool,
    },
    Number(String),
    /// A constant or function name as written (`true`, `null`, `PHP_EOL`, `__DIR__`, `App\Models\User`).
    Name(String),
    /// A variable's name without its `$`.
    Variable(String),
    Array(Vec<Item>),
    Call {
        callee: Callee,
        args: Vec<Arg>,
    },
    Property {
        receiver: Box<Expr>,
        name: String,
        nullsafe: bool,
    },
    /// `Class::NAME` or `Class::class`.
    ClassConstant {
        class: Box<Expr>,
        name: String,
    },
    /// `Class::$name`.
    StaticProperty {
        class: Box<Expr>,
        name: String,
    },
    Index {
        target: Box<Expr>,
        index: Option<Box<Expr>>,
    },
    New {
        /// The class instantiated, or `None` for an anonymous class.
        class: Option<Box<Expr>>,
        args: Vec<Arg>,
        /// An anonymous class's declaration.
        body: Option<Box<Class>>,
    },
    Closure(Box<Function>),
    Unary {
        op: String,
        operand: Box<Expr>,
    },
    Binary {
        op: String,
        left: Box<Expr>,
        right: Box<Expr>,
    },
    Ternary {
        condition: Box<Expr>,
        then: Option<Box<Expr>>,
        otherwise: Box<Expr>,
    },
    Assign {
        op: String,
        target: Box<Expr>,
        value: Box<Expr>,
    },
    /// Anything else (`match`, variable variables, `list()` targets), kept only as its span.
    Other,
}

#[derive(Clone, Debug)]
pub enum Callee {
    /// `name(...)`.
    Function(String),
    /// `$receiver->name(...)` or `?->`.
    Method { receiver: Box<Expr>, name: String, nullsafe: bool },
    /// `Class::name(...)`.
    Static { class: Box<Expr>, name: String },
    /// `$callable(...)` and the like.
    Dynamic(Box<Expr>),
}

#[derive(Clone, Debug)]
pub struct Arg {
    /// A named argument's name.
    pub name: Option<String>,
    pub value: Expr,
    pub spread: bool,
}

#[derive(Clone, Debug)]
pub struct Item {
    pub key: Option<Expr>,
    pub value: Expr,
    pub spread: bool,
}

#[derive(Clone, Debug)]
pub struct Param {
    /// Without its `$`.
    pub name: String,
    /// Its type as written, if any.
    pub kind: Option<String>,
    pub default: Option<Expr>,
}

#[derive(Clone, Debug)]
pub struct Function {
    pub name: Option<String>,
    pub params: Vec<Param>,
    /// A closure's `use` variables, without their `$`.
    pub uses: Vec<String>,
    /// An arrow function's body is one `return` of its expression.
    pub body: Vec<Stmt>,
    pub arrow: bool,
    pub line: usize,
}

#[derive(Clone, Debug)]
pub struct Class {
    pub name: Option<String>,
    /// `class`, `interface`, `trait` or `enum`.
    pub kind: String,
    pub extends: Vec<String>,
    pub implements: Vec<String>,
    pub members: Vec<Member>,
    pub line: usize,
}

#[derive(Clone, Debug)]
pub enum Member {
    Method {
        function: Function,
        modifiers: Vec<String>,
    },
    Property {
        name: String,
        default: Option<Expr>,
        modifiers: Vec<String>,
        line: usize,
    },
    Constant {
        name: String,
        value: Expr,
        line: usize,
    },
    /// `use Trait;`, enum cases and anything else, by span.
    Other {
        line: usize,
        span: Range<usize>,
    },
}

#[derive(Clone, Debug)]
pub struct Stmt {
    pub kind: StmtKind,
    pub line: usize,
    pub span: Range<usize>,
}

#[derive(Clone, Debug)]
pub enum StmtKind {
    Expr(Expr),
    Return(Option<Expr>),
    /// `if`, its `elseif`s and its `else`.
    If {
        branches: Vec<(Expr, Vec<Stmt>)>,
        otherwise: Option<Vec<Stmt>>,
    },
    /// `foreach`, `for`, `while`, `do` or `switch`: its keyword, its header's expressions and its body.
    Loop {
        keyword: String,
        header: Vec<Expr>,
        body: Vec<Stmt>,
    },
    Try {
        body: Vec<Stmt>,
        catches: Vec<Vec<Stmt>>,
        finally: Option<Vec<Stmt>>,
    },
    Block(Vec<Stmt>),
    Namespace {
        name: String,
        body: Option<Vec<Stmt>>,
    },
    /// `use` imports of classes: each imported name and its alias (the name's last segment unless `as` names one).
    /// `use function` and `use const` imports aren't listed.
    Use(Vec<(String, String)>),
    Class(Class),
    Function(Function),
    /// A statement read but not modeled: `declare`, `echo`, `global`, `static`, `unset`, `break`, `const` and the like.
    Other,
    /// A statement the reader couldn't read, with why.
    Unparsed(String),
}

/// Binary operators and their precedence, higher binding tighter, after PHP's.
fn binary(token: &Token) -> Option<(u8, bool)> {
    if token.kind == Kind::Name {
        return match token.text.to_ascii_lowercase().as_str() {
            "or" => Some((1, false)),
            "xor" => Some((2, false)),
            "and" => Some((3, false)),
            "instanceof" => Some((19, false)),
            _ => None,
        };
    }
    if token.kind != Kind::Punct {
        return None;
    }
    let (precedence, right) = match token.text.as_str() {
        "??" => (6, true),
        "||" => (7, false),
        "&&" => (8, false),
        "|" => (9, false),
        "^" => (10, false),
        "&" => (11, false),
        "==" | "!=" | "===" | "!==" | "<>" | "<=>" => (12, false),
        "<" | "<=" | ">" | ">=" => (13, false),
        "." => (14, false),
        "<<" | ">>" => (15, false),
        "+" | "-" => (16, false),
        "*" | "/" | "%" => (17, false),
        "**" => (20, true),
        _ => return None,
    };
    Some((precedence, right))
}

const ASSIGNMENT: u8 = 4;
const TERNARY: u8 = 5;
/// What unary operators (`!`, `-`, casts) bind their operand at.
const UNARY: u8 = 18;
/// What `include`, `require`, `print`, `yield` and `throw` take: everything up to an assignment.
const LANGUAGE_CONSTRUCT: u8 = ASSIGNMENT;

const ASSIGNMENTS: [&str; 14] = [
    "=", "+=", "-=", "*=", "/=", ".=", "%=", "**=", "??=", "&=", "|=", "^=", "<<=", ">>=",
];
const CASTS: [&str; 10] = [
    "int", "integer", "bool", "boolean", "float", "double", "string", "array", "object", "unset",
];
const MODIFIERS: [&str; 8] = ["public", "protected", "private", "static", "abstract", "final", "readonly", "var"];

struct Parser<'a> {
    tokens: Vec<Token>,
    at: usize,
    source: &'a str,
}

type Parsed<T> = std::result::Result<T, String>;

impl Parser<'_> {
    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.at)
    }

    fn peek_at(&self, offset: usize) -> Option<&Token> {
        self.tokens.get(self.at + offset)
    }

    fn is(&self, punct: &str) -> bool {
        self.peek().is_some_and(|t| t.is(punct))
    }

    fn is_word(&self, word: &str) -> bool {
        self.peek().is_some_and(|t| t.is_word(word))
    }

    /// Whether the next token ends a statement: `;`, `?>` or the end of the file.
    fn at_end_of_statement(&self) -> bool {
        self.peek().is_none_or(|t| t.is(";") || t.is("?>"))
    }

    fn next(&mut self) -> Parsed<Token> {
        let token = self.peek().cloned().ok_or_else(|| "unexpected end of file".to_owned())?;
        self.at += 1;
        Ok(token)
    }

    fn eat(&mut self, punct: &str) -> bool {
        let found = self.is(punct);
        if found {
            self.at += 1;
        }
        found
    }

    fn eat_word(&mut self, word: &str) -> bool {
        let found = self.is_word(word);
        if found {
            self.at += 1;
        }
        found
    }

    fn expect(&mut self, punct: &str) -> Parsed<()> {
        if self.eat(punct) {
            return Ok(());
        }
        Err(match self.peek() {
            Some(token) => format!("expected `{punct}`, found `{}` on line {}", token.text, token.line),
            None => format!("expected `{punct}` before the end of the file"),
        })
    }

    fn end_of_statement(&mut self) -> Parsed<()> {
        if self.eat(";") || self.eat("?>") || self.peek().is_none() || self.is("}") {
            return Ok(());
        }
        self.expect(";")
    }

    fn start(&self) -> (usize, usize) {
        self.peek()
            .map_or((self.source.len(), self.tokens.last().map_or(1, |t| t.line)), |t| {
                (t.span.start, t.line)
            })
    }

    /// Where the last token read ends.
    fn end(&self) -> usize {
        self.at.checked_sub(1).map_or(0, |index| self.tokens[index].span.end)
    }

    fn expr_from(&self, kind: ExprKind, (start, line): (usize, usize)) -> Expr {
        Expr {
            kind,
            line,
            span: start..self.end().max(start),
        }
    }

    fn name(&mut self) -> Parsed<String> {
        match self.next()? {
            token if token.kind == Kind::Name => Ok(token.text),
            token => Err(format!("expected a name, found `{}` on line {}", token.text, token.line)),
        }
    }

    /// Skips tokens to just past the bracket matching the one just read.
    fn skip_balanced(&mut self, open: &str) -> Parsed<()> {
        let close = match open {
            "(" => ")",
            "[" | "#[" => "]",
            _ => "}",
        };
        let mut depth = 1;
        while depth > 0 {
            let token = self.next()?;
            if token.is("(") || token.is("[") || token.is("{") || token.kind == Kind::AttributeOpen {
                depth += 1;
            } else if token.is(")") || token.is("]") || token.is("}") {
                depth -= 1;
                if depth == 0 && !token.is(close) {
                    return Err(format!("`{open}` closed by `{}` on line {}", token.text, token.line));
                }
            }
        }
        Ok(())
    }

    fn skip_attributes(&mut self) -> Parsed<()> {
        while self
            .peek()
            .is_some_and(|t| t.kind == Kind::AttributeOpen || t.kind == Kind::DocComment)
        {
            let token = self.next()?;
            if token.kind == Kind::AttributeOpen {
                self.skip_balanced("#[")?;
            }
        }
        Ok(())
    }

    /// Skips a type, up to the token that follows it (a variable, `{`, `=>`, `;`, `=`, `,` or `)`).
    fn skip_type(&mut self) -> Parsed<Option<String>> {
        let start = self.start().0;
        let mut any = false;
        while let Some(token) = self.peek() {
            let part = token.kind == Kind::Name || token.is("?") || token.is("|") || token.is("(") || token.is(")") && any;
            let intersection = token.is("&") && self.peek_at(1).is_some_and(|next| next.kind == Kind::Name || next.is("("));
            if !(part || intersection) {
                break;
            }
            // A `)` ends a parameter list rather than a DNF type unless one opened.
            if token.is(")") && !self.source[start..token.span.start].contains('(') {
                break;
            }
            any = true;
            self.at += 1;
        }
        Ok(any.then(|| self.source[start..self.end()].to_owned()))
    }

    // Statements.

    fn statements_until(&mut self, close: Option<&str>) -> Vec<Stmt> {
        let mut statements = Vec::new();
        loop {
            while self.peek().is_some_and(|t| t.kind == Kind::DocComment) || self.eat(";") || self.eat("?>") {
                if self.peek().is_some_and(|t| t.kind == Kind::DocComment) {
                    self.at += 1;
                }
            }
            match (self.peek(), close) {
                (None, _) => break,
                (Some(token), Some(close)) if token.is(close) => break,
                _ => {}
            }
            statements.push(self.statement());
        }
        statements
    }

    /// One statement; one the reader can't read is [`StmtKind::Unparsed`], ending at the statement's end.
    fn statement(&mut self) -> Stmt {
        let (start, line) = self.start();
        let at = self.at;
        let kind = match self.statement_kind() {
            Ok(kind) => kind,
            Err(reason) => {
                self.at = at;
                self.recover();
                StmtKind::Unparsed(reason)
            }
        };
        if self.at == at {
            // Never stall on a token nothing reads.
            self.at += 1;
        }
        Stmt {
            kind,
            line,
            span: start..self.end().max(start),
        }
    }

    /// Skips to just past the end of the statement starting here: a `;` outside brackets, or the `}` closing a block
    /// that isn't followed by more of an expression.
    fn recover(&mut self) {
        let mut depth = 0usize;
        while let Some(token) = self.peek().cloned() {
            if depth == 0 && token.is("}") {
                return;
            }
            self.at += 1;
            if token.is("(") || token.is("[") || token.is("{") || token.kind == Kind::AttributeOpen {
                depth += 1;
            } else if token.is(")") || token.is("]") || token.is("}") {
                depth = depth.saturating_sub(1);
                let continues = self
                    .peek()
                    .is_some_and(|t| t.is(")") || t.is(",") || t.is("->") || t.is("?->") || t.is(";") || t.is("("));
                if depth == 0 && token.is("}") && !continues {
                    return;
                }
            } else if depth == 0 && (token.is(";") || token.is("?>")) {
                return;
            }
        }
    }

    fn body(&mut self) -> Parsed<Vec<Stmt>> {
        if self.eat("{") {
            let body = self.statements_until(Some("}"));
            self.expect("}")?;
            return Ok(body);
        }
        let statement = self.statement();
        Ok(match statement.kind {
            StmtKind::Block(body) => body,
            _ => vec![statement],
        })
    }

    /// A control structure's body, in braces, as one statement, or in the alternative syntax (`: … endif;`).
    fn control_body(&mut self, ends: &[&str]) -> Parsed<Vec<Stmt>> {
        if !self.eat(":") {
            return self.body();
        }
        let mut body = Vec::new();
        loop {
            if self.peek().is_none() {
                return Err("unterminated alternative syntax".into());
            }
            if ends.iter().any(|end| self.is_word(end)) {
                return Ok(body);
            }
            body.push(self.statement());
        }
    }

    fn parenthesized(&mut self) -> Parsed<Expr> {
        self.expect("(")?;
        let expr = self.expr(0)?;
        self.expect(")")?;
        Ok(expr)
    }

    fn statement_kind(&mut self) -> Parsed<StmtKind> {
        self.skip_attributes()?;
        let token = self.peek().cloned().ok_or("unexpected end of file")?;
        if token.is("{") {
            self.at += 1;
            let body = self.statements_until(Some("}"));
            self.expect("}")?;
            return Ok(StmtKind::Block(body));
        }
        if token.kind != Kind::Name {
            return self.expression_statement();
        }
        let word = token.text.to_ascii_lowercase();
        let next = self.peek_at(1).cloned();
        let followed = |punct: &str| next.as_ref().is_some_and(|t| t.is(punct));
        // A keyword used as a name (`Route::if`) is a static call's class or method, never a statement keyword.
        if followed("::") || followed("->") {
            return self.expression_statement();
        }
        if followed(":") && !["else", "default", "case"].contains(&word.as_str()) {
            // A `goto` label.
            self.at += 2;
            return Ok(StmtKind::Other);
        }
        match word.as_str() {
            "if" => self.if_statement(),
            "foreach" | "for" | "while" | "switch" => self.loop_statement(&word),
            "do" => {
                self.at += 1;
                let body = self.body()?;
                if !self.eat_word("while") {
                    return Err("expected `while` after a `do` block".into());
                }
                let header = vec![self.parenthesized()?];
                self.end_of_statement()?;
                Ok(StmtKind::Loop {
                    keyword: word,
                    header,
                    body,
                })
            }
            "try" => {
                self.at += 1;
                let body = self.body()?;
                let mut catches = Vec::new();
                while self.eat_word("catch") {
                    self.expect("(")?;
                    self.skip_balanced("(")?;
                    catches.push(self.body()?);
                }
                let finally = if self.eat_word("finally") { Some(self.body()?) } else { None };
                Ok(StmtKind::Try { body, catches, finally })
            }
            "return" => {
                self.at += 1;
                let value = if self.at_end_of_statement() || self.is("}") {
                    None
                } else {
                    Some(self.expr(0)?)
                };
                self.end_of_statement()?;
                Ok(StmtKind::Return(value))
            }
            "namespace" if !followed("\\") => {
                self.at += 1;
                let name = if self.peek().is_some_and(|t| t.kind == Kind::Name) {
                    self.name()?
                } else {
                    String::new()
                };
                if self.eat("{") {
                    let body = self.statements_until(Some("}"));
                    self.expect("}")?;
                    return Ok(StmtKind::Namespace { name, body: Some(body) });
                }
                self.end_of_statement()?;
                Ok(StmtKind::Namespace { name, body: None })
            }
            "use" => self.use_statement(),
            "abstract" | "final" | "readonly" | "class" | "interface" | "trait" | "enum"
                if word != "enum" || next.as_ref().is_some_and(|t| t.kind == Kind::Name) =>
            {
                while self.eat_word("abstract") || self.eat_word("final") || self.eat_word("readonly") {}
                Ok(StmtKind::Class(self.class_declaration()?))
            }
            "function" if next.as_ref().is_some_and(|t| t.kind == Kind::Name || t.is("&")) => {
                self.at += 1;
                self.eat("&");
                let name = self.name()?;
                let mut function = self.function_rest(Some(name), token.line)?;
                function.arrow = false;
                Ok(StmtKind::Function(function))
            }
            "declare" | "echo" | "print" | "global" | "unset" | "break" | "continue" | "goto" | "const" => self.other_statement(),
            "static" if next.as_ref().is_some_and(|t| t.kind == Kind::Variable) => self.other_statement(),
            _ => self.expression_statement(),
        }
    }

    fn other_statement(&mut self) -> Parsed<StmtKind> {
        self.recover();
        Ok(StmtKind::Other)
    }

    fn expression_statement(&mut self) -> Parsed<StmtKind> {
        let expr = self.expr(0)?;
        self.end_of_statement()?;
        Ok(StmtKind::Expr(expr))
    }

    fn if_statement(&mut self) -> Parsed<StmtKind> {
        self.at += 1;
        let mut branches = Vec::new();
        let condition = self.parenthesized()?;
        let body = self.control_body(&["elseif", "else", "endif"])?;
        branches.push((condition, body));
        let mut otherwise = None;
        loop {
            if self.eat_word("elseif")
                || (self.is_word("else") && self.peek_at(1).is_some_and(|t| t.is_word("if")) && {
                    self.at += 2;
                    true
                })
            {
                let condition = self.parenthesized()?;
                let body = self.control_body(&["elseif", "else", "endif"])?;
                branches.push((condition, body));
            } else if self.eat_word("else") {
                otherwise = Some(self.control_body(&["endif"])?);
                break;
            } else {
                break;
            }
        }
        if self.eat_word("endif") {
            self.end_of_statement()?;
        }
        Ok(StmtKind::If { branches, otherwise })
    }

    fn loop_statement(&mut self, keyword: &str) -> Parsed<StmtKind> {
        self.at += 1;
        self.expect("(")?;
        let mut header = Vec::new();
        while !self.is(")") {
            if self.eat(";") || self.eat(",") || self.eat_word("as") || self.eat("=>") {
                continue;
            }
            if self.eat("&") {
                continue;
            }
            header.push(self.expr(0)?);
        }
        self.expect(")")?;
        let end = format!("end{keyword}");
        let body = if keyword == "switch" {
            self.switch_body()?
        } else if keyword == "while" && self.eat(";") {
            Vec::new()
        } else {
            self.control_body(&[end.as_str()])?
        };
        if self.eat_word(&end) {
            self.end_of_statement()?;
        }
        Ok(StmtKind::Loop {
            keyword: keyword.to_owned(),
            header,
            body,
        })
    }

    fn switch_body(&mut self) -> Parsed<Vec<Stmt>> {
        let alternative = self.eat(":");
        if !alternative {
            self.expect("{")?;
        }
        let close = if alternative { "endswitch" } else { "}" };
        let mut body = Vec::new();
        loop {
            if self.peek().is_none() {
                return Err("unterminated switch".into());
            }
            if self.is(close) || self.is_word(close) {
                if !alternative {
                    self.at += 1;
                }
                return Ok(body);
            }
            if self.eat_word("case") {
                self.expr(0)?;
                if !(self.eat(":") || self.eat(";")) {
                    return Err("expected `:` after a case".into());
                }
            } else if self.eat_word("default") {
                if !(self.eat(":") || self.eat(";")) {
                    return Err("expected `:` after default".into());
                }
            } else {
                body.push(self.statement());
            }
        }
    }

    fn use_statement(&mut self) -> Parsed<StmtKind> {
        self.at += 1;
        let kind = if self.eat_word("function") {
            "function"
        } else if self.eat_word("const") {
            "const"
        } else {
            "class"
        };
        let mut imports = Vec::new();
        loop {
            let name = self.name()?;
            if self.is("\\") && self.peek_at(1).is_some_and(|t| t.is("{")) {
                // A group use: `use App\Models\{User, Team as Group};`.
                self.at += 2;
                let prefix = name.trim_start_matches('\\').to_owned();
                while !self.is("}") {
                    self.eat_word("function");
                    self.eat_word("const");
                    let member = self.name()?;
                    let alias = if self.eat_word("as") {
                        self.name()?
                    } else {
                        last_segment(&member).to_owned()
                    };
                    imports.push((format!("{prefix}\\{member}"), alias));
                    if !self.eat(",") {
                        break;
                    }
                }
                self.expect("}")?;
            } else {
                let alias = if self.eat_word("as") {
                    self.name()?
                } else {
                    last_segment(&name).to_owned()
                };
                imports.push((name.trim_start_matches('\\').to_owned(), alias));
            }
            if !self.eat(",") {
                break;
            }
        }
        // A trait's `use` in a class body has its own syntax; a closure's is read with the closure.
        if self.is("{") {
            self.at += 1;
            self.skip_balanced("{")?;
            return Ok(StmtKind::Other);
        }
        self.end_of_statement()?;
        if kind != "class" {
            return Ok(StmtKind::Other);
        }
        Ok(StmtKind::Use(imports))
    }

    fn names_list(&mut self) -> Parsed<Vec<String>> {
        let mut names = vec![self.name()?];
        while self.eat(",") {
            names.push(self.name()?);
        }
        Ok(names)
    }

    /// A class, interface, trait or enum from its keyword.
    fn class_declaration(&mut self) -> Parsed<Class> {
        let token = self.next()?;
        let kind = token.text.to_ascii_lowercase();
        let name = self.name()?;
        if kind == "enum" && self.eat(":") {
            self.name()?;
        }
        self.class_rest(Some(name), kind, token.line)
    }

    fn class_rest(&mut self, name: Option<String>, kind: String, line: usize) -> Parsed<Class> {
        let mut extends = Vec::new();
        let mut implements = Vec::new();
        loop {
            if self.eat_word("extends") {
                extends = self.names_list()?;
            } else if self.eat_word("implements") {
                implements = self.names_list()?;
            } else {
                break;
            }
        }
        self.expect("{")?;
        let mut members = Vec::new();
        while !self.eat("}") {
            if self.peek().is_none() {
                return Err(format!("unterminated {kind} body"));
            }
            members.push(self.member()?);
        }
        Ok(Class {
            name,
            kind,
            extends,
            implements,
            members,
            line,
        })
    }

    fn member(&mut self) -> Parsed<Member> {
        self.skip_attributes()?;
        let (start, line) = self.start();
        let mut modifiers = Vec::new();
        while let Some(token) = self.peek().filter(|t| MODIFIERS.iter().any(|m| t.is_word(m))) {
            // `static function`, `public static $x` and `private readonly Foo $x`.
            modifiers.push(token.text.to_ascii_lowercase());
            self.at += 1;
        }
        let other = |parser: &mut Self| Member::Other {
            line,
            span: start..parser.end(),
        };
        if self.is_word("use") || self.is_word("case") {
            self.recover();
            return Ok(other(self));
        }
        if self.eat_word("const") {
            // `const NAME = value;`, with an optional type before the name since PHP 8.3.
            if self.peek_at(1).is_some_and(|t| t.kind == Kind::Name) {
                self.skip_type()?;
            }
            let name = self.name()?;
            self.expect("=")?;
            let value = self.expr(0)?;
            while self.eat(",") {
                self.name()?;
                self.expect("=")?;
                self.expr(0)?;
            }
            self.end_of_statement()?;
            return Ok(Member::Constant { name, value, line });
        }
        if self.eat_word("function") {
            self.eat("&");
            let name = self.next()?.text;
            let function = self.function_rest(Some(name), line)?;
            return Ok(Member::Method { function, modifiers });
        }
        self.skip_type()?;
        let Some(variable) = self.peek().filter(|t| t.kind == Kind::Variable).cloned() else {
            self.recover();
            return Ok(other(self));
        };
        self.at += 1;
        let default = if self.eat("=") { Some(self.expr(0)?) } else { None };
        if self.is("{") {
            // A property's hooks.
            self.at += 1;
            self.skip_balanced("{")?;
        } else {
            while self.eat(",") {
                self.next()?;
                if self.eat("=") {
                    self.expr(0)?;
                }
            }
            self.end_of_statement()?;
        }
        Ok(Member::Property {
            name: variable.text[1..].to_owned(),
            default,
            modifiers,
            line,
        })
    }

    fn params(&mut self) -> Parsed<Vec<Param>> {
        self.expect("(")?;
        let mut params = Vec::new();
        while !self.eat(")") {
            self.skip_attributes()?;
            while self.peek().is_some_and(|t| MODIFIERS.iter().any(|m| t.is_word(m))) {
                self.at += 1;
            }
            let kind = self.skip_type()?;
            self.eat("&");
            self.eat("...");
            let token = self.next()?;
            if token.kind != Kind::Variable {
                return Err(format!("expected a parameter, found `{}` on line {}", token.text, token.line));
            }
            let default = if self.eat("=") { Some(self.expr(0)?) } else { None };
            if self.is("{") {
                // A promoted property's hooks.
                self.at += 1;
                self.skip_balanced("{")?;
            }
            params.push(Param {
                name: token.text[1..].to_owned(),
                kind,
                default,
            });
            if !self.eat(",") {
                self.expect(")")?;
                break;
            }
        }
        Ok(params)
    }

    /// A function's parameters, `use` list, return type and body, from its `(`.
    fn function_rest(&mut self, name: Option<String>, line: usize) -> Parsed<Function> {
        let params = self.params()?;
        let mut uses = Vec::new();
        if self.eat_word("use") {
            self.expect("(")?;
            while !self.eat(")") {
                self.eat("&");
                let token = self.next()?;
                if token.kind == Kind::Variable {
                    uses.push(token.text[1..].to_owned());
                }
                self.eat(",");
            }
        }
        if self.eat(":") {
            self.skip_type()?;
        }
        let body = if self.eat(";") {
            Vec::new()
        } else {
            self.expect("{")?;
            let body = self.statements_until(Some("}"));
            self.expect("}")?;
            body
        };
        Ok(Function {
            name,
            params,
            uses,
            body,
            arrow: false,
            line,
        })
    }

    // Expressions.

    fn expr(&mut self, minimum: u8) -> Parsed<Expr> {
        let start = self.start();
        let mut left = self.unary()?;
        loop {
            let Some(token) = self.peek().cloned() else { break };
            if token.is("?") && minimum <= TERNARY {
                self.at += 1;
                let then = if self.eat(":") {
                    None
                } else {
                    let then = self.expr(ASSIGNMENT)?;
                    self.expect(":")?;
                    Some(Box::new(then))
                };
                let otherwise = self.expr(TERNARY + 1)?;
                left = self.expr_from(
                    ExprKind::Ternary {
                        condition: Box::new(left),
                        then,
                        otherwise: Box::new(otherwise),
                    },
                    start,
                );
                continue;
            }
            if token.kind == Kind::Punct && ASSIGNMENTS.contains(&token.text.as_str()) && minimum <= ASSIGNMENT {
                self.at += 1;
                self.eat("&");
                let value = self.expr(ASSIGNMENT)?;
                left = self.expr_from(
                    ExprKind::Assign {
                        op: token.text,
                        target: Box::new(left),
                        value: Box::new(value),
                    },
                    start,
                );
                continue;
            }
            let Some((precedence, right)) = binary(&token) else { break };
            if precedence < minimum {
                break;
            }
            self.at += 1;
            let operand = self.expr(if right { precedence } else { precedence + 1 })?;
            left = self.expr_from(
                ExprKind::Binary {
                    op: token.text.to_ascii_lowercase(),
                    left: Box::new(left),
                    right: Box::new(operand),
                },
                start,
            );
        }
        Ok(left)
    }

    fn unary(&mut self) -> Parsed<Expr> {
        let start = self.start();
        let token = self.peek().cloned().ok_or("unexpected end of file")?;
        let op = if token.kind == Kind::Punct && ["!", "-", "+", "~", "@", "&", "++", "--"].contains(&token.text.as_str()) {
            Some((token.text.clone(), UNARY))
        } else if token.is("(")
            && self.peek_at(1).is_some_and(|t| CASTS.iter().any(|c| t.is_word(c)))
            && self.peek_at(2).is_some_and(|t| t.is(")"))
        {
            let cast = format!("({})", self.peek_at(1).unwrap().text.to_ascii_lowercase());
            self.at += 2;
            Some((cast, UNARY))
        } else if [
            "include",
            "include_once",
            "require",
            "require_once",
            "print",
            "yield",
            "throw",
            "clone",
        ]
        .iter()
        .any(|word| token.is_word(word))
        {
            let precedence = if token.is_word("clone") { UNARY } else { LANGUAGE_CONSTRUCT };
            Some((token.text.to_ascii_lowercase(), precedence))
        } else {
            None
        };
        if let Some((op, precedence)) = op {
            self.at += 1;
            if op == "yield" && (self.at_end_of_statement() || self.is(")") || self.is(",")) {
                return Ok(self.expr_from(ExprKind::Other, start));
            }
            if op == "yield" {
                self.eat_word("from");
            }
            let operand = self.expr(precedence)?;
            if op == "yield" && self.eat("=>") {
                // `yield $key => $value`.
                let value = self.expr(precedence)?;
                return Ok(self.expr_from(
                    ExprKind::Unary {
                        op,
                        operand: Box::new(value),
                    },
                    start,
                ));
            }
            return Ok(self.expr_from(
                ExprKind::Unary {
                    op,
                    operand: Box::new(operand),
                },
                start,
            ));
        }
        let primary = self.primary()?;
        self.postfix(primary, start)
    }

    fn primary(&mut self) -> Parsed<Expr> {
        let start = self.start();
        self.skip_attributes()?;
        let token = self.next()?;
        let kind = match &token.kind {
            Kind::String { interpolated } => ExprKind::String {
                value: token.value.clone(),
                interpolated: *interpolated,
            },
            Kind::Number => ExprKind::Number(token.text.clone()),
            Kind::Variable => ExprKind::Variable(token.text[1..].to_owned()),
            Kind::Name => return self.named(token, start),
            Kind::Punct if token.is("[") => ExprKind::Array(self.items("]")?),
            Kind::Punct if token.is("(") => {
                let inner = self.expr(0)?;
                self.expect(")")?;
                // A parenthesized expression keeps its parentheses in its span.
                return Ok(Expr {
                    span: start.0..self.end(),
                    ..inner
                });
            }
            Kind::Punct if token.is("$") => {
                // A variable variable: `$$name` or `${expr}`.
                if self.eat("{") {
                    self.skip_balanced("{")?;
                } else {
                    self.next()?;
                }
                ExprKind::Other
            }
            _ => return Err(format!("unexpected `{}` on line {}", token.text, token.line)),
        };
        Ok(self.expr_from(kind, start))
    }

    /// An expression starting with a name: a keyword expression (`new`, `function`, `fn`, `match`, `array(`,
    /// `list(`, `isset(`), or a constant or function name.
    fn named(&mut self, token: Token, start: (usize, usize)) -> Parsed<Expr> {
        let word = token.text.to_ascii_lowercase();
        match word.as_str() {
            "new" => return self.new_expression(start),
            "static" if self.is_word("function") || self.is_word("fn") => {
                let token = self.next()?;
                return self.named(token, start);
            }
            "function" | "fn" => {
                self.eat("&");
                let function = if word == "fn" {
                    let params = self.params()?;
                    if self.eat(":") {
                        self.skip_type()?;
                    }
                    self.expect("=>")?;
                    let body_start = self.start();
                    let value = self.expr(ASSIGNMENT)?;
                    let span = body_start.0..self.end();
                    Function {
                        name: None,
                        params,
                        uses: Vec::new(),
                        body: vec![Stmt {
                            line: value.line,
                            kind: StmtKind::Return(Some(value)),
                            span,
                        }],
                        arrow: true,
                        line: token.line,
                    }
                } else {
                    self.function_rest(None, token.line)?
                };
                return Ok(self.expr_from(ExprKind::Closure(Box::new(function)), start));
            }
            "match" if self.is("(") => {
                self.at += 1;
                self.skip_balanced("(")?;
                self.expect("{")?;
                self.skip_balanced("{")?;
                return Ok(self.expr_from(ExprKind::Other, start));
            }
            "array" if self.is("(") => {
                self.at += 1;
                let items = self.items(")")?;
                return Ok(self.expr_from(ExprKind::Array(items), start));
            }
            "list" if self.is("(") => {
                self.at += 1;
                self.skip_balanced("(")?;
                return Ok(self.expr_from(ExprKind::Other, start));
            }
            _ => {}
        }
        Ok(self.expr_from(ExprKind::Name(token.text), start))
    }

    fn new_expression(&mut self, start: (usize, usize)) -> Parsed<Expr> {
        self.skip_attributes()?;
        if self.is_word("class") {
            let line = self.next()?.line;
            let args = if self.is("(") { self.args()? } else { Vec::new() };
            let body = self.class_rest(None, "class".into(), line)?;
            return Ok(self.expr_from(
                ExprKind::New {
                    class: None,
                    args,
                    body: Some(Box::new(body)),
                },
                start,
            ));
        }
        let class_start = self.start();
        let class = match self.next()? {
            token if token.kind == Kind::Name => self.expr_from(ExprKind::Name(token.text), class_start),
            token if token.kind == Kind::Variable => {
                let variable = self.expr_from(ExprKind::Variable(token.text[1..].to_owned()), class_start);
                // `new $this->class` and `new static::$map['x']` instantiate what the property holds.
                self.class_reference(variable, class_start)?
            }
            token if token.is("(") => {
                let inner = self.expr(0)?;
                self.expect(")")?;
                inner
            }
            token => return Err(format!("unexpected `{}` after new on line {}", token.text, token.line)),
        };
        let args = if self.is("(") { self.args()? } else { Vec::new() };
        Ok(self.expr_from(
            ExprKind::New {
                class: Some(Box::new(class)),
                args,
                body: None,
            },
            start,
        ))
    }

    /// The property and index accesses after a `new $variable`, without calls.
    fn class_reference(&mut self, mut expr: Expr, start: (usize, usize)) -> Parsed<Expr> {
        loop {
            if self.is("->") || self.is("?->") {
                let nullsafe = self.next()?.text == "?->";
                let name = self.name()?;
                expr = self.expr_from(
                    ExprKind::Property {
                        receiver: Box::new(expr),
                        name,
                        nullsafe,
                    },
                    start,
                );
            } else if self.eat("[") {
                let index = self.expr(0)?;
                self.expect("]")?;
                expr = self.expr_from(
                    ExprKind::Index {
                        target: Box::new(expr),
                        index: Some(Box::new(index)),
                    },
                    start,
                );
            } else {
                return Ok(expr);
            }
        }
    }

    fn postfix(&mut self, mut expr: Expr, start: (usize, usize)) -> Parsed<Expr> {
        loop {
            if self.is("->") || self.is("?->") {
                let nullsafe = self.next()?.text == "?->";
                let member = self.next()?;
                let name = match member.kind {
                    Kind::Name => member.text,
                    Kind::Variable => member.text,
                    _ if member.is("{") => {
                        self.skip_balanced("{")?;
                        "{…}".into()
                    }
                    _ => return Err(format!("unexpected `{}` after -> on line {}", member.text, member.line)),
                };
                if self.is("(") {
                    let args = self.args()?;
                    expr = self.expr_from(
                        ExprKind::Call {
                            callee: Callee::Method {
                                receiver: Box::new(expr),
                                name,
                                nullsafe,
                            },
                            args,
                        },
                        start,
                    );
                } else {
                    expr = self.expr_from(
                        ExprKind::Property {
                            receiver: Box::new(expr),
                            name,
                            nullsafe,
                        },
                        start,
                    );
                }
            } else if self.eat("::") {
                let member = self.next()?;
                match member.kind {
                    Kind::Variable => {
                        expr = self.expr_from(
                            ExprKind::StaticProperty {
                                class: Box::new(expr),
                                name: member.text[1..].to_owned(),
                            },
                            start,
                        );
                    }
                    Kind::Name if self.is("(") => {
                        let args = self.args()?;
                        expr = self.expr_from(
                            ExprKind::Call {
                                callee: Callee::Static {
                                    class: Box::new(expr),
                                    name: member.text,
                                },
                                args,
                            },
                            start,
                        );
                    }
                    Kind::Name => {
                        expr = self.expr_from(
                            ExprKind::ClassConstant {
                                class: Box::new(expr),
                                name: member.text,
                            },
                            start,
                        );
                    }
                    _ if member.is("{") => {
                        self.skip_balanced("{")?;
                        expr = self.expr_from(ExprKind::Other, start);
                    }
                    _ => return Err(format!("unexpected `{}` after :: on line {}", member.text, member.line)),
                }
            } else if self.is("(") {
                let args = self.args()?;
                let callee = match expr.kind {
                    ExprKind::Name(name) => Callee::Function(name),
                    _ => Callee::Dynamic(Box::new(expr)),
                };
                expr = self.expr_from(ExprKind::Call { callee, args }, start);
            } else if self.eat("[") {
                let index = if self.is("]") { None } else { Some(Box::new(self.expr(0)?)) };
                self.expect("]")?;
                expr = self.expr_from(
                    ExprKind::Index {
                        target: Box::new(expr),
                        index,
                    },
                    start,
                );
            } else if self.is("{") && matches!(expr.kind, ExprKind::Variable(_)) && !self.peek().is_some_and(|t| t.spaced) {
                // `$string{0}`, removed in PHP 8 but still in old sources.
                self.at += 1;
                self.skip_balanced("{")?;
                expr = self.expr_from(ExprKind::Other, start);
            } else if self.is("++") || self.is("--") {
                self.at += 1;
                expr = self.expr_from(ExprKind::Other, start);
            } else {
                return Ok(expr);
            }
        }
    }

    fn args(&mut self) -> Parsed<Vec<Arg>> {
        self.expect("(")?;
        let mut args = Vec::new();
        while !self.eat(")") {
            let start = self.start();
            if self.is("...") && self.peek_at(1).is_some_and(|t| t.is(")")) {
                // A first-class callable: `strlen(...)`.
                self.at += 1;
                args.push(Arg {
                    name: None,
                    value: self.expr_from(ExprKind::Other, start),
                    spread: false,
                });
                continue;
            }
            let spread = self.eat("...");
            let named = self.peek().is_some_and(|t| t.kind == Kind::Name) && self.peek_at(1).is_some_and(|t| t.is(":"));
            let name = if named {
                let name = self.next()?.text;
                self.at += 1;
                Some(name)
            } else {
                None
            };
            let value = self.expr(0)?;
            args.push(Arg { name, value, spread });
            if !self.eat(",") {
                self.expect(")")?;
                break;
            }
        }
        Ok(args)
    }

    fn items(&mut self, close: &str) -> Parsed<Vec<Item>> {
        let mut items = Vec::new();
        while !self.eat(close) {
            if self.eat(",") {
                // A skipped element of a destructuring: `[, $second]`.
                continue;
            }
            let spread = self.eat("...");
            let first = self.expr(0)?;
            let item = if self.eat("=>") {
                Item {
                    key: Some(first),
                    value: self.expr(0)?,
                    spread,
                }
            } else {
                Item {
                    key: None,
                    value: first,
                    spread,
                }
            };
            items.push(item);
            if !self.eat(",") {
                self.expect(close)?;
                break;
            }
        }
        Ok(items)
    }
}

/// A qualified name's last segment: `Route` for `Illuminate\Support\Facades\Route`.
pub fn last_segment(name: &str) -> &str {
    name.rsplit('\\').next().unwrap_or(name)
}

/// The statements of PHP `source`; only source the lexer can't read (an unterminated string, comment or heredoc) is
/// an error, naming `path` and its line.
pub fn parse(source: &str, path: &str) -> Result<Vec<Stmt>> {
    let mut tokens = lex(source, path)?;
    // Doc comments document; nothing here reads them.
    tokens.retain(|token| token.kind != Kind::DocComment);
    let mut parser = Parser { tokens, at: 0, source };
    Ok(parser.statements_until(None))
}

#[cfg(test)]
mod tests;
