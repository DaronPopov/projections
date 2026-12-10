//! A migration file's `up()`, applied to the schema: the `Schema` facade's calls (`create`, `table`, `drop`,
//! `dropIfExists`, `rename`, `dropColumns`), conditions on what exists (`Schema::hasTable`, `hasColumn`), and calls to
//! the migration's own methods. What it can't follow is listed, never guessed.

use crate::blueprint;
use crate::state::{Origin, State, Unresolved};
use projections_extractor_php_support::{
    Expr, ExprKind, Function, Literal, Member, Names, Root, Scope, Stmt, StmtKind, bind, chain, parse,
};
use std::collections::BTreeMap;

const SCHEMA: &str = "Illuminate\\Support\\Facades\\Schema";
const DB: &str = "Illuminate\\Support\\Facades\\DB";
/// How deeply a migration's methods may call each other before the reader stops following them.
const MAX_DEPTH: usize = 8;
/// The longest an unresolved statement is quoted, in characters.
const QUOTE_LENGTH: usize = 400;

/// What a migration's statements are read in.
pub struct Reader<'a> {
    pub path: &'a str,
    pub source: &'a str,
    pub names: Names,
    pub variables: BTreeMap<String, Literal>,
    /// The migration's properties with literal defaults (`$this->table`).
    pub properties: BTreeMap<String, Literal>,
    /// The migration's methods, by lowercase name.
    pub methods: BTreeMap<String, &'a Function>,
    /// The migration's `$connection`, or `""`.
    pub connection: String,
    pub depth: usize,
}

impl Reader<'_> {
    pub fn origin(&self, line: usize) -> Origin {
        Origin {
            source: self.path.to_owned(),
            line,
        }
    }

    /// An expression's source, with its whitespace collapsed, cut short when long.
    pub fn text(&self, expr: &Expr) -> String {
        let text = self.source.get(expr.span.clone()).unwrap_or_default();
        let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
        if collapsed.chars().count() > QUOTE_LENGTH {
            collapsed.chars().take(QUOTE_LENGTH - 1).chain(['…']).collect()
        } else {
            collapsed
        }
    }

    pub fn literal(&self, expr: &Expr) -> Option<Literal> {
        if let ExprKind::Property { receiver, name, .. } = &expr.kind
            && matches!(&receiver.kind, ExprKind::Variable(this) if this == "this")
        {
            return self.properties.get(name).cloned();
        }
        let scope = Scope {
            names: &self.names,
            variables: &self.variables,
            directory: self.path.rsplit_once('/').map_or("", |(directory, _)| directory),
        };
        scope.literal(expr)
    }

    pub fn string(&self, expr: Option<&Expr>) -> Option<String> {
        self.literal(expr?)?.to_text()
    }

    /// A string or a list of strings: `'email'`, `['first', 'last']`.
    pub fn strings(&self, expr: Option<&Expr>) -> Option<Vec<String>> {
        self.literal(expr?)?.strings()
    }

    pub fn unresolved(&self, state: &mut State, expr: &Expr, reason: &str) {
        state.unresolved.push(Unresolved {
            text: self.text(expr),
            reason: reason.to_owned(),
            origin: self.origin(expr.line),
        });
    }

    fn unresolved_statement(&self, state: &mut State, statement: &Stmt, reason: &str) {
        let text = self.source.get(statement.span.clone()).unwrap_or_default();
        let first = text.lines().next().unwrap_or_default().trim().to_owned();
        state.unresolved.push(Unresolved {
            text: first,
            reason: reason.to_owned(),
            origin: self.origin(statement.line),
        });
    }

    /// Whether a condition holds, when it only asks what the schema has: `Schema::hasTable`, `hasColumn`,
    /// `hasColumns` and `hasIndex`, negated and combined with `!`, `&&` and `||`, and `true` and `false`.
    pub fn condition(&self, state: &State, current: Option<&crate::state::Table>, expr: &Expr) -> Option<bool> {
        match &expr.kind {
            ExprKind::Unary { op, operand } if op == "!" => self.condition(state, current, operand).map(|v| !v),
            ExprKind::Binary { op, left, right } => {
                let (left, right) = (self.condition(state, current, left), self.condition(state, current, right));
                match op.to_ascii_lowercase().as_str() {
                    "&&" | "and" => match (left, right) {
                        (Some(false), _) | (_, Some(false)) => Some(false),
                        (Some(true), Some(true)) => Some(true),
                        _ => None,
                    },
                    "||" | "or" => match (left, right) {
                        (Some(true), _) | (_, Some(true)) => Some(true),
                        (Some(false), Some(false)) => Some(false),
                        _ => None,
                    },
                    _ => None,
                }
            }
            ExprKind::Name(_) => match self.literal(expr)? {
                Literal::Bool(value) => Some(value),
                _ => None,
            },
            ExprKind::Call { .. } => {
                let chain = chain(expr)?;
                let (connection, link) = self.schema_call(&chain)?;
                let table = |name: &str| -> Option<&crate::state::Table> {
                    match current {
                        Some(table) if table.connection == connection && table.name.eq_ignore_ascii_case(name) => Some(table),
                        _ => state.table(&connection, name),
                    }
                };
                let args = bind(link.args, &["table", "column"])?;
                let name = self.string(args[0])?;
                match link.name.to_ascii_lowercase().as_str() {
                    "hastable" => Some(table(&name).is_some()),
                    "hascolumn" => {
                        let column = self.string(args[1])?;
                        Some(table(&name).is_some_and(|t| t.column(&column).is_some()))
                    }
                    "hascolumns" => {
                        let columns = self.strings(args[1])?;
                        Some(table(&name).is_some_and(|t| columns.iter().all(|c| t.column(c).is_some())))
                    }
                    "hasindex" => {
                        let index = self.literal(args[1]?)?;
                        let found = table(&name).is_some_and(|t| match &index {
                            Literal::Array(_) => {
                                let columns = index.strings().unwrap_or_default();
                                t.indexes.iter().any(|i| i.columns == columns)
                            }
                            other => other
                                .to_text()
                                .is_some_and(|n| t.indexes.iter().any(|i| i.name.eq_ignore_ascii_case(&n))),
                        });
                        Some(found)
                    }
                    _ => None,
                }
            }
            _ => None,
        }
    }

    /// The connection a `Schema` facade call is made on and its operation: `Schema::create(...)` or
    /// `Schema::connection('analytics')->create(...)`.
    fn schema_call<'c>(
        &self,
        chain: &'c projections_extractor_php_support::Chain<'c>,
    ) -> Option<(String, projections_extractor_php_support::Link<'c>)> {
        let Root::Static(class) = chain.root else {
            return None;
        };
        if !self.names.is(class, SCHEMA) {
            return None;
        }
        match chain.links.as_slice() {
            [link] => Some((self.connection.clone(), *link)),
            [connection, link] if connection.name.eq_ignore_ascii_case("connection") => {
                let name = self.string(bind(connection.args, &["name"])?[0])?;
                Some((name, *link))
            }
            _ => None,
        }
    }

    /// Applies statements to the schema.
    pub fn run(&mut self, state: &mut State, statements: &[Stmt]) {
        for statement in statements {
            match &statement.kind {
                StmtKind::Expr(expr) => self.expr(state, expr),
                StmtKind::If { branches, otherwise } => {
                    let mut taken = None;
                    let mut known = true;
                    for (condition, body) in branches {
                        match self.condition(state, None, condition) {
                            Some(true) => {
                                taken = Some(body.as_slice());
                                break;
                            }
                            Some(false) => {}
                            None => {
                                known = false;
                                break;
                            }
                        }
                    }
                    if !known {
                        self.unresolved_statement(state, statement, "the condition depends on more than the schema");
                        continue;
                    }
                    if let Some(body) = taken.or(otherwise.as_deref()) {
                        self.run(state, body);
                    }
                }
                StmtKind::Block(body) => self.run(state, body),
                StmtKind::Try { body, .. } => self.run(state, body),
                StmtKind::Return(_) => return,
                StmtKind::Loop { .. } => self.unresolved_statement(state, statement, "a loop's changes depend on its values"),
                StmtKind::Unparsed(reason) => self.unresolved_statement(state, statement, reason),
                StmtKind::Other | StmtKind::Use(_) | StmtKind::Namespace { .. } | StmtKind::Class(_) | StmtKind::Function(_) => {}
            }
        }
    }

    fn expr(&mut self, state: &mut State, expr: &Expr) {
        if let ExprKind::Assign { op, target, value } = &expr.kind {
            if let ExprKind::Variable(name) = &target.kind {
                match (op.as_str(), self.literal(value)) {
                    ("=", Some(value)) => {
                        self.variables.insert(name.clone(), value);
                    }
                    _ => {
                        self.variables.remove(name);
                    }
                }
            }
            // An assignment changes no schema, unless its value does.
            if matches!(value.kind, ExprKind::Call { .. }) {
                self.expr(state, value);
            }
            return;
        }
        let Some(calls) = chain(expr) else {
            self.unresolved(state, expr, "not a schema builder call");
            return;
        };
        if let Some((connection, link)) = self.schema_call(&calls) {
            self.schema(state, &connection, link, expr);
            return;
        }
        match calls.root {
            Root::Static(class) if self.names.is(class, DB) => {
                let first = calls.links[0].name.to_ascii_lowercase();
                if matches!(first.as_str(), "table" | "insert" | "update" | "delete" | "query") {
                    self.skip(state, expr, "changes rows, not the schema");
                } else {
                    self.unresolved(state, expr, "runs SQL, which Projections doesn't interpret");
                }
            }
            Root::Variable("this") if calls.links.len() == 1 => {
                let link = calls.links[0];
                match self.methods.get(&link.name.to_ascii_lowercase()).copied() {
                    Some(function) if link.args.is_empty() && function.params.is_empty() && self.depth < MAX_DEPTH => {
                        let saved = std::mem::take(&mut self.variables);
                        self.depth += 1;
                        self.run(state, &function.body);
                        self.depth -= 1;
                        self.variables = saved;
                    }
                    _ => self.unresolved(state, expr, "calls a method with arguments"),
                }
            }
            Root::Static(class)
                if ["Artisan", "Log", "Cache", "Config"]
                    .iter()
                    .any(|c| class.trim_start_matches('\\') == *c)
                    || class.ends_with("Seeder") =>
            {
                self.skip(state, expr, "changes no schema Projections reads")
            }
            _ => self.unresolved(state, expr, "not a schema builder call"),
        }
    }

    fn skip(&self, state: &mut State, expr: &Expr, reason: &str) {
        state.skipped.push(Unresolved {
            text: self.text(expr),
            reason: reason.to_owned(),
            origin: self.origin(expr.line),
        });
    }

    /// The body of a closure passed as a callback, and its first parameter's name.
    pub fn callback(expr: Option<&Expr>) -> Option<(&Function, Option<&str>)> {
        match &expr?.kind {
            ExprKind::Closure(function) => Some((function, function.params.first().map(|p| p.name.as_str()))),
            _ => None,
        }
    }

    fn schema(&mut self, state: &mut State, connection: &str, link: projections_extractor_php_support::Link, expr: &Expr) {
        let origin = self.origin(expr.line);
        let method = link.name.to_ascii_lowercase();
        match method.as_str() {
            "create" | "table" => {
                let Some(args) = bind(link.args, &["table", "callback"]) else {
                    return self.unresolved(state, expr, "its arguments are spread");
                };
                let Some(name) = self.string(args[0]) else {
                    return self.unresolved(state, expr, "the table name is computed");
                };
                let Some((function, Some(variable))) = Self::callback(args[1]) else {
                    return self.unresolved(state, expr, "the Blueprint callback isn't a closure");
                };
                blueprint::apply(self, state, connection, &name, method == "create", function, variable, &origin);
            }
            "drop" | "dropifexists" => match self.string(bind(link.args, &["table"]).and_then(|a| a[0])) {
                Some(name) => state.drop(connection, &name, method == "dropifexists", &origin),
                None => self.unresolved(state, expr, "the table name is computed"),
            },
            "rename" => {
                let args = bind(link.args, &["from", "to"]).unwrap_or_default();
                match (
                    self.string(args.first().copied().flatten()),
                    self.string(args.get(1).copied().flatten()),
                ) {
                    (Some(from), Some(to)) => state.rename(connection, &from, &to, &origin),
                    _ => self.unresolved(state, expr, "the table name is computed"),
                }
            }
            "dropcolumns" => {
                let args = bind(link.args, &["table", "columns"]).unwrap_or_default();
                match (
                    self.string(args.first().copied().flatten()),
                    self.strings(args.get(1).copied().flatten()),
                ) {
                    (Some(name), Some(columns)) => {
                        let table = state.table_for_change(connection, &name, &origin);
                        for column in columns {
                            table.drop_column(&column);
                        }
                    }
                    _ => self.unresolved(state, expr, "the table or column names are computed"),
                }
            }
            "withoutforeignkeyconstraints" => match Self::callback(link.args.first().map(|a| &a.value)) {
                Some((function, _)) => self.run(state, &function.body),
                None => self.unresolved(state, expr, "the callback isn't a closure"),
            },
            "defaultstringlength" => match self.string(link.args.first().map(|a| &a.value)).and_then(|l| l.parse().ok()) {
                Some(length) => state.string_length = Some(length),
                None => self.unresolved(state, expr, "the length is computed"),
            },
            "disableforeignkeyconstraints"
            | "enableforeignkeyconstraints"
            | "hastable"
            | "hascolumn"
            | "hascolumns"
            | "hasindex"
            | "getcolumns"
            | "getcolumnlisting"
            | "getindexes"
            | "gettables" => {}
            _ => self.unresolved(state, expr, "a Schema builder method Projections doesn't apply"),
        }
    }
}

/// The class a migration file returns or declares, and the `up()` it runs.
fn migration_class(statements: &[Stmt]) -> Option<&projections_extractor_php_support::Class> {
    for statement in statements {
        let class = match &statement.kind {
            StmtKind::Return(Some(Expr {
                kind: ExprKind::New { body: Some(class), .. },
                ..
            })) => Some(class.as_ref()),
            StmtKind::Class(class) => Some(class),
            StmtKind::Namespace { body: Some(body), .. } => migration_class(body),
            _ => None,
        };
        if let Some(class) = class.filter(|class| {
            class.members.iter().any(
                |m| matches!(m, Member::Method { function, .. } if function.name.as_deref().is_some_and(|n| n.eq_ignore_ascii_case("up"))),
            )
        }) {
            return Some(class);
        }
    }
    None
}

/// Applies the migration at `path` to `state`; an error only when PHP's lexer can't read the file.
pub fn apply(state: &mut State, path: &str, source: &str) -> anyhow::Result<()> {
    let statements = parse(source, path)?;
    let Some(class) = migration_class(&statements) else {
        state.unresolved.push(Unresolved {
            text: path.rsplit('/').next().unwrap_or(path).to_owned(),
            reason: "the file declares no migration class with an up() method".into(),
            origin: Origin {
                source: path.to_owned(),
                line: 1,
            },
        });
        return Ok(());
    };
    let names = Names::of(&statements);
    let mut reader = Reader {
        path,
        source,
        names,
        variables: BTreeMap::new(),
        properties: BTreeMap::new(),
        methods: BTreeMap::new(),
        connection: String::new(),
        depth: 0,
    };
    for member in &class.members {
        match member {
            Member::Property {
                name,
                default: Some(default),
                ..
            } => {
                if let Some(value) = reader.literal(default) {
                    reader.properties.insert(name.clone(), value);
                }
            }
            Member::Method { function, .. } => {
                if let Some(name) = &function.name {
                    reader.methods.insert(name.to_ascii_lowercase(), function);
                }
            }
            _ => {}
        }
    }
    if let Some(connection) = reader.properties.get("connection").and_then(Literal::to_text) {
        reader.connection = connection;
    }
    let up = reader.methods["up"];
    reader.run(state, &up.body);
    Ok(())
}
