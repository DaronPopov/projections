//! Evaluates an AppHost's source as far as it can be read without running it:
//! the builder `DistributedApplication.CreateBuilder` returns, the resources
//! each `Add*` call on it (or on another resource) adds, the variables that
//! hold them, and what each chained call says about a resource. Helper
//! methods declared in the AppHost's project are followed with their arguments bound.
//! Whatever needs the program to run (a name computed at run time, a
//! resource a helper in a package returns) is recorded as unresolved.

mod branches;
mod catalogs;
mod collections;
mod configure;
mod eval;
mod objects;
mod resources;
mod statements;
mod values;
mod variables;

use crate::constants::{self, Constants};
use crate::parse::{self, Body, Expr, Item, Method, Parameter};
use serde_json::{Map, Value as Json};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub(crate) use values::join;

/// An AppHost: the directory of its project (or file-based app) and what its source declares.
#[derive(Debug, Default)]
pub(crate) struct AppHost {
    pub directory: String,
    pub label: String,
    /// Its project file, when it has one (a file-based AppHost has none).
    pub project: Option<String>,
    pub files: Vec<String>,
    /// The projects its `Projects.*` types name: the class name to the project file's path.
    pub projects: BTreeMap<String, String>,
    /// The directories of the other projects it references, such as a shared project of constants.
    pub references: Vec<String>,
    /// The repository's directories that hold one project file, to it: a project named by its directory is that file.
    pub project_files: BTreeMap<String, String>,
    /// The `const` fields its source and the projects it references declare.
    pub constants: Constants,
    /// The conditional compilation symbols its project defines (`<DefineConstants>`).
    pub symbols: crate::lexer::Symbols,
    pub resources: BTreeMap<String, Resource>,
    pub edges: BTreeMap<(String, String, String), Edge>,
    pub unresolved: Vec<Unresolved>,
}

impl AppHost {
    /// The project file a project's repository path names: a directory with one project file is that file, so
    /// `AddProject("api", "../Api")` and `Projects.Api` name the same project.
    pub fn project_file(&self, path: &str) -> String {
        self.project_files.get(path).cloned().unwrap_or_else(|| path.to_owned())
    }
}

#[derive(Debug)]
pub(crate) struct Resource {
    /// The condition of the conditional compilation branch (`#if`) that adds it, when the known symbols don't decide
    /// it: a resource of the same name in another branch is another resource.
    pub condition: Option<String>,
    pub kind: &'static str,
    pub data: Map<String, Json>,
    pub endpoints: BTreeMap<String, Map<String, Json>>,
    pub calls: Vec<String>,
    pub conditional: bool,
    pub file: String,
    pub line: usize,
}

#[derive(Debug)]
pub(crate) struct Edge {
    /// The calls that make it, with what they name (`WithEnvironment(API_URL)`).
    pub via: BTreeSet<String>,
    pub conditional: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct Unresolved {
    pub file: String,
    pub line: usize,
    pub message: String,
}

#[derive(Clone, Debug, PartialEq)]
enum Value {
    Builder,
    Resource(String),
    /// Something of a resource: an endpoint (named when constant), its connection string, a property.
    Part(String, Option<String>),
    Str(String),
    /// What a condition chooses between: a variable assigned in a branch, a conditional expression, a helper's returns.
    Either(Vec<Value>),
    /// An object or collection the source constructs: what it holds, each with the member that holds it when named.
    Object(Vec<(Option<String>, Value)>),
    /// A member of an enum the AppHost's project declares: the enum's name and the member's.
    Enum(String, String),
    /// `null`: no resource, so a call on it makes none (see `Evaluator::dispatch`). A helper that returns one only
    /// under a condition (`if (!enabled) return null;`) returns either it or a resource.
    Null,
    Unknown,
}

/// One value for `values`: the value they all are, else each that they may be.
fn merge(values: Vec<Value>) -> Value {
    let mut options: Vec<Value> = Vec::new();
    for value in values {
        let flat = match value {
            Value::Either(inner) => inner,
            other => vec![other],
        };
        for value in flat {
            if !options.contains(&value) {
                options.push(value);
            }
        }
    }
    match options.len() {
        0 => Value::Unknown,
        1 => options.pop().unwrap_or(Value::Unknown),
        _ => Value::Either(options),
    }
}

/// The locals of a helper being followed.
#[derive(Default)]
struct Frame {
    locals: HashMap<String, Value>,
    /// A local function's: it also sees the locals of the method it is declared in.
    closure: bool,
    /// How many conditions enclosed the call: more, and a statement is under one of the helper's own.
    entry: usize,
    /// How many of those were conditional compilation branches.
    compiled: usize,
    /// What its `return`s under a condition give, and how many conditions that adds to what follows them.
    returns: Vec<Value>,
    diverged: usize,
    /// Its type parameters, bound to the call's type arguments (`TProject` to `Projects.Api`).
    types: HashMap<String, String>,
}

/// Nested helper calls followed at most.
const MAX_DEPTH: usize = 16;

/// The literal that is [`Value::Null`].
const NULL: &str = "null";

/// Reads one source file of `app`.
#[cfg(test)]
pub(crate) fn evaluate(app: &mut AppHost, file: &str, source: &str) {
    evaluate_with(app, file, source, &[]);
}

/// Reads one source file of `app`, following calls into the helpers it and `others` (file, source), the AppHost
/// project's other files, declare.
pub(crate) fn evaluate_with(app: &mut AppHost, file: &str, source: &str, others: &[(String, String)]) {
    let lexed = crate::lexer::lex_with(source, &app.symbols);
    let tokens = lexed.tokens;
    let items = parse::items(&tokens);
    let mut conditions = HashMap::new();
    conditions.insert(file.to_owned(), lexed.conditions);
    let other_tokens: Vec<(&str, Vec<crate::lexer::Token>)> = others
        .iter()
        .map(|(other, source)| {
            let lexed = crate::lexer::lex_with(source, &app.symbols);
            conditions.insert(other.clone(), lexed.conditions);
            (other.as_str(), lexed.tokens)
        })
        .collect();
    let other_items: Vec<(&str, Vec<Item>)> = other_tokens.iter().map(|(other, tokens)| (*other, parse::items(tokens))).collect();
    let mut methods = Vec::new();
    collect_methods(&items, &mut methods, false, None, file);
    for (other, items) in &other_items {
        collect_methods(items, &mut methods, false, None, other);
    }
    let mut records = HashMap::new();
    collect_records(&items, &mut records);
    let mut enums = HashMap::new();
    catalogs::collect_enums(&items, &mut enums);
    for (_, items) in &other_items {
        collect_records(items, &mut records);
        catalogs::collect_enums(items, &mut enums);
    }
    let mut imports: HashMap<&str, Vec<String>> = HashMap::new();
    imports.insert(file, constants::imports(&tokens));
    for (other, tokens) in &other_tokens {
        imports.insert(other, constants::imports(tokens));
    }
    let mut evaluator = Evaluator {
        app,
        file,
        main_file: file,
        methods: &methods,
        records,
        imports,
        globals: HashMap::new(),
        frames: Vec::new(),
        conditional: 0,
        compiled: 0,
        conditions,
        directives: Vec::new(),
        tests: Vec::new(),
        enums,
        line: 0,
    };
    evaluator.items(&items);
    // A method of this file that creates a builder and that nothing in the file calls, such as a class's instance
    // method, runs as an entry point. One that is called runs where it is, under the conditions it is called under.
    let own = |method: &&Method| method.file == file;
    let uncalled = |name: &str| {
        let written = tokens
            .windows(2)
            .filter(|pair| pair[0].keyword(name) && (pair[1].is("(") || pair[1].is("<")))
            .count();
        written <= methods.iter().filter(own).filter(|method| method.name == name).count()
    };
    for (index, method) in methods.iter().enumerate() {
        if own(&method) && !method.local && method.name != "Main" && creates_builder(&method.body) && uncalled(&method.name) {
            evaluator.inline(index, None, &[], Vec::new(), &[], 0);
        }
    }
}

/// The positional records (and classes with a primary constructor) `items` declare, by name: their properties in
/// order, which `new Services(api, identity)` sets.
fn collect_records(items: &[Item], records: &mut HashMap<String, Vec<String>>) {
    for item in items {
        let head = match item {
            Item::Statement(tokens) => tokens,
            Item::Block { head, body } => {
                collect_records(body, records);
                head
            }
        };
        if let Some((name, parameters)) = parse::primary_constructor(head) {
            records.entry(name).or_insert(parameters);
        }
    }
}

/// Whether a method's body calls `DistributedApplication.CreateBuilder`.
fn creates_builder(body: &Body) -> bool {
    match body {
        Body::Block(items) => items.iter().any(item_creates_builder),
        Body::Expression(expr) => expr_creates_builder(expr),
    }
}

fn item_creates_builder(item: &Item) -> bool {
    let calls = |tokens: &[crate::lexer::Token]| {
        tokens
            .windows(3)
            .any(|window| window[0].keyword("DistributedApplication") && window[1].is(".") && window[2].keyword("CreateBuilder"))
    };
    match item {
        Item::Statement(tokens) => calls(tokens),
        Item::Block { head, body } => calls(head) || body.iter().any(item_creates_builder),
    }
}

fn expr_creates_builder(expr: &Expr) -> bool {
    match expr {
        Expr::Call { target, name, args, .. } => {
            (name == "CreateBuilder"
                && target
                    .as_deref()
                    .is_some_and(|target| constants::dotted(target).is_some_and(|path| path.ends_with("DistributedApplication"))))
                || target.as_deref().is_some_and(expr_creates_builder)
                || args.iter().any(|arg| expr_creates_builder(&arg.value))
        }
        Expr::Member { target, .. } => expr_creates_builder(target),
        Expr::Concat(parts) | Expr::Either(parts) => parts.iter().any(expr_creates_builder),
        Expr::Tested { test, value } => expr_creates_builder(test) || expr_creates_builder(value),
        _ => false,
    }
}

/// Whether a source file declares an AppHost: it calls `DistributedApplication.CreateBuilder`.
pub(crate) fn declares_app_host(source: &str) -> bool {
    if !source.contains("CreateBuilder") {
        return false;
    }
    let tokens = crate::lexer::lex(source);
    tokens
        .windows(3)
        .any(|window| window[0].keyword("DistributedApplication") && window[1].is(".") && window[2].keyword("CreateBuilder"))
}

/// The methods `items` in `file` declare; `local` when they are inside a method's body (local functions), with the
/// receiver of the extension block they are in, if they are.
fn collect_methods<'a>(items: &'a [Item], methods: &mut Vec<Method<'a>>, local: bool, receiver: Option<&Parameter>, file: &'a str) {
    let add = |method: Method<'a>, static_member: bool| {
        let mut method = Method { local, file, ..method };
        // An extension block's instance members extend its receiver; its static members don't.
        if let Some(receiver) = receiver
            && !static_member
            && !method.parameters.first().is_some_and(|p| p.receiver)
        {
            method.parameters.insert(0, receiver.clone());
        }
        method
    };
    let is_static = |head: &[crate::lexer::Token]| head.iter().take_while(|t| !t.is("(")).any(|t| t.keyword("static"));
    for item in items {
        match item {
            Item::Statement(tokens) => {
                if let Some(method) = parse::method(tokens, None) {
                    methods.push(add(method, is_static(tokens)));
                } else if receiver.is_some()
                    && let Some(property) = parse::property(tokens)
                {
                    // An extension block's property, such as a catalog's `string Name => service.Entry.Name`.
                    methods.push(add(property, is_static(tokens)));
                }
            }
            Item::Block { head, body } => match parse::method(head, Some(body)) {
                Some(method) => {
                    methods.push(add(method, is_static(head)));
                    collect_methods(body, methods, true, None, file);
                }
                None => {
                    let extension = parse::extension_receiver(head);
                    collect_methods(body, methods, local, extension.as_ref().or(receiver), file);
                }
            },
        }
    }
}

struct Evaluator<'a, 'm> {
    app: &'a mut AppHost,
    /// The file being read: the AppHost's, or a helper's being followed.
    file: &'m str,
    /// The AppHost's file, whose variables are `globals`.
    main_file: &'m str,
    methods: &'a [Method<'m>],
    /// The positional records the AppHost's project declares: their properties, in order.
    records: HashMap<String, Vec<String>>,
    /// The classes each file imports with `using static`, whose constants it names unqualified.
    imports: HashMap<&'m str, Vec<String>>,
    globals: HashMap<String, Value>,
    /// The helpers being followed, innermost last.
    frames: Vec<Frame>,
    /// How many conditions or loops enclose what is being read.
    conditional: usize,
    /// How many of those are conditional compilation branches, within which an assignment is exact: each branch
    /// starts from the variables before its group, and the group merges them after it.
    compiled: usize,
    /// Each file's conditional compilation branches that the known symbols don't decide, by line.
    conditions: HashMap<String, crate::lexer::Conditions>,
    /// The conditions of those that enclose what is being read (and the calls that led to it), each an operand of
    /// `&&`.
    directives: Vec<String>,
    /// The own tests of those branches, outermost first (`UseSqlServer`, `else`), each with its file, group and branch:
    /// what a resource added there is keyed by.
    tests: Vec<(Branch, String)>,
    /// The members of each enum the AppHost's project declares, by the enum's name.
    enums: HashMap<String, catalogs::Declared>,
    /// The line of the statement being read, in `file`.
    line: usize,
}

/// A conditional compilation branch: its file, its `#if` group's ID in the file and its index in the group.
type Branch = (String, usize, usize);

const CONDITIONS: [&str; 7] = ["if", "else", "while", "for", "foreach", "switch", "catch"];
