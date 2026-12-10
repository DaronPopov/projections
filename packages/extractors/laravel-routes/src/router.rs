//! Route files evaluated as Laravel's router evaluates them: the `Route` facade's verbs, groups and resources, with
//! the attributes chained before them and the modifiers chained after, closures and included files run in their
//! group, conditions recorded as written, and loops over literal lists expanded. What needs the running application
//! is listed as unresolved, never guessed.

use crate::middleware::Middlewares;
use crate::resources::{self, Names as ResourceNames, Resource};
use crate::route::{Action, Group, Route, Unresolved, join_paths};
use projections_extractor_php_support::{
    Chain, Expr, ExprKind, Function, Link, Literal, Member, Names, Root, Scope, Stmt, StmtKind, bind, chain, normalize, parse,
};
use std::collections::BTreeMap;

const ROUTE: &str = "Illuminate\\Support\\Facades\\Route";
/// Facades a provider calls that declare no routes.
const NOT_ROUTES: [&str; 9] = ["parent", "RateLimiter", "Gate", "View", "Blade", "Vite", "Event", "URL", "Model"];
/// How deeply included files and called methods may nest before the reader stops following them.
const MAX_DEPTH: usize = 12;
/// The longest a declaration is quoted, in characters.
const QUOTE_LENGTH: usize = 300;
/// `Route::redirect`'s default status, and `permanentRedirect`'s.
const REDIRECT_STATUS: &str = "302";
const PERMANENT_REDIRECT_STATUS: &str = "301";
/// `whereUuid`'s and `whereUlid`'s patterns, as Laravel's `RouteRegexConstraints` writes them.
const UUID_PATTERN: &str = "[\\da-fA-F]{8}-[\\da-fA-F]{4}-[\\da-fA-F]{4}-[\\da-fA-F]{4}-[\\da-fA-F]{12}";
const ULID_PATTERN: &str = "[0-7][0-9a-hjkmnp-tv-zA-HJKMNP-TV-Z]{25}";

/// What a file is read in: its names, the variables bound to literals, and, in a class, its properties and methods.
pub struct Env<'s> {
    pub path: &'s str,
    pub source: &'s str,
    pub names: &'s Names,
    pub variables: BTreeMap<String, Literal>,
    pub properties: BTreeMap<String, Literal>,
    pub methods: BTreeMap<String, &'s Function>,
}

impl Env<'_> {
    /// An expression's source, its whitespace collapsed, cut short when long.
    pub fn text(&self, expr: &Expr) -> String {
        quote(self.source.get(expr.span.clone()).unwrap_or_default())
    }
}

fn quote(text: &str) -> String {
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() > QUOTE_LENGTH {
        collapsed.chars().take(QUOTE_LENGTH - 1).chain(['…']).collect()
    } else {
        collapsed
    }
}

/// The routes, middleware and unresolved declarations read from an application.
#[derive(Default)]
pub struct Read {
    pub routes: Vec<Route>,
    pub unresolved: Vec<Unresolved>,
    pub middleware: Middlewares,
    /// Each route file read, and whether the application's registration reached it.
    pub files: Vec<(String, bool)>,
}

pub struct Router<'r> {
    /// The application's directory: `""` or ending in `/`.
    pub root: String,
    read: &'r dyn Fn(&str) -> Option<String>,
    pub out: Read,
    /// The files being read, innermost last.
    stack: Vec<String>,
    /// `Route::pattern()`'s global parameter patterns.
    patterns: BTreeMap<String, String>,
    depth: usize,
}

impl<'r> Router<'r> {
    pub fn new(root: &str, read: &'r dyn Fn(&str) -> Option<String>) -> Self {
        Router {
            root: root.to_owned(),
            read,
            out: Read::default(),
            stack: Vec::new(),
            patterns: BTreeMap::new(),
            depth: 0,
        }
    }

    pub fn source(&self, path: &str) -> Option<String> {
        (self.read)(path)
    }

    /// Whether a route file has been read.
    pub fn visited(&self, path: &str) -> bool {
        self.out.files.iter().any(|(file, _)| file == path)
    }

    /// The literal value of `expr`: a literal, `$this->property`, or a path `base_path()`, `app_path()` or
    /// `__DIR__` builds, as a repository-relative path.
    pub fn literal(&self, env: &Env, expr: &Expr) -> Option<Literal> {
        match &expr.kind {
            ExprKind::Property { receiver, name, .. } if matches!(&receiver.kind, ExprKind::Variable(v) if v == "this") => {
                env.properties.get(name).cloned()
            }
            ExprKind::Call {
                callee: projections_extractor_php_support::Callee::Function(function),
                args,
            } if matches!(function.as_str(), "base_path" | "app_path" | "database_path") => {
                let relative = match args.first() {
                    Some(arg) => self.literal(env, &arg.value)?.to_text()?,
                    None => String::new(),
                };
                let base = match function.as_str() {
                    "app_path" => format!("{}app", self.root),
                    "database_path" => format!("{}database", self.root),
                    _ => self.root.trim_end_matches('/').to_owned(),
                };
                Some(Literal::String(join_paths(&base, &relative)))
            }
            ExprKind::Binary { op, left, right } if op == "." => {
                let left = self.literal(env, left)?.to_text()?;
                let right = self.literal(env, right)?.to_text()?;
                Some(Literal::String(left + &right))
            }
            _ => {
                let scope = Scope {
                    names: env.names,
                    variables: &env.variables,
                    directory: env.path.rsplit_once('/').map_or("", |(directory, _)| directory),
                };
                scope.literal(expr)
            }
        }
    }

    pub fn string(&self, env: &Env, expr: Option<&Expr>) -> Option<String> {
        self.literal(env, expr?)?.to_text()
    }

    /// The strings of every argument: `middleware('auth', 'verified')` or `middleware(['auth', 'verified'])`.
    pub fn strings(&self, env: &Env, link: &Link) -> Option<Vec<String>> {
        let mut all = Vec::new();
        for arg in link.args {
            if arg.spread {
                return None;
            }
            all.extend(self.literal(env, &arg.value)?.strings()?);
        }
        Some(all)
    }

    pub fn unresolved(&mut self, env: &Env, expr: &Expr, reason: &str, group: &Group) {
        self.out.unresolved.push(Unresolved {
            text: env.text(expr),
            reason: reason.to_owned(),
            conditions: group.conditions.clone(),
            source: env.path.to_owned(),
            line: expr.line,
        });
    }

    fn unresolved_statement(&mut self, env: &Env, statement: &Stmt, reason: &str, group: &Group) {
        let text = env.source.get(statement.span.clone()).unwrap_or_default();
        self.out.unresolved.push(Unresolved {
            text: quote(text.lines().next().unwrap_or_default()),
            reason: reason.to_owned(),
            conditions: group.conditions.clone(),
            source: env.path.to_owned(),
            line: statement.line,
        });
    }

    /// Reads the route file at `path` (repository-relative) in `group`. `registered` when the application's routing
    /// registration (or a file it reads) includes it.
    pub fn file(&mut self, path: &str, group: &Group, registered: bool, from: Option<(&Env, &Expr)>) {
        let Some(path) = normalize(path) else {
            if let Some((env, expr)) = from {
                self.unresolved(env, expr, "the file is outside the repository", group);
            }
            return;
        };
        let fail = |router: &mut Self, reason: &str| match from {
            Some((env, expr)) => router.unresolved(env, expr, reason, group),
            None => router.out.unresolved.push(Unresolved {
                text: path.clone(),
                reason: reason.to_owned(),
                conditions: group.conditions.clone(),
                source: path.clone(),
                line: 1,
            }),
        };
        if self.stack.contains(&path) || self.depth >= MAX_DEPTH {
            return fail(self, "the file includes itself");
        }
        let Some(source) = self.source(&path) else {
            return fail(self, &format!("{path} isn't in the repository"));
        };
        let statements = match parse(&source, &path) {
            Ok(statements) => statements,
            Err(error) => return fail(self, &format!("PHP Projections can't read: {error}")),
        };
        if !self.visited(&path) {
            self.out.files.push((path.clone(), registered));
        }
        let names = Names::of(&statements);
        let mut env = Env {
            path: &path,
            source: &source,
            names: &names,
            variables: BTreeMap::new(),
            properties: BTreeMap::new(),
            methods: BTreeMap::new(),
        };
        self.stack.push(path.clone());
        self.depth += 1;
        self.run(&mut env, &statements, group);
        self.depth -= 1;
        self.stack.pop();
    }

    /// Runs a class's method by name, if it has one that takes nothing.
    pub fn method(&mut self, env: &mut Env, name: &str, group: &Group) -> bool {
        let Some(function) = env.methods.get(&name.to_ascii_lowercase()).copied() else {
            return false;
        };
        if self.depth >= MAX_DEPTH || !function.params.is_empty() {
            return false;
        }
        self.depth += 1;
        self.run(env, &function.body, group);
        self.depth -= 1;
        true
    }

    pub fn run(&mut self, env: &mut Env, statements: &[Stmt], group: &Group) {
        for statement in statements {
            match &statement.kind {
                StmtKind::Expr(expr) => self.expr(env, expr, group),
                StmtKind::Return(Some(expr)) => {
                    // An arrow function's body, or a provider's `return $this->...`.
                    if matches!(expr.kind, ExprKind::Call { .. }) {
                        self.expr(env, expr, group);
                    }
                    return;
                }
                StmtKind::Return(None) => return,
                StmtKind::If { branches, otherwise } => self.conditional(env, branches, otherwise.as_deref(), group),
                StmtKind::Loop { keyword, header, body } if keyword == "foreach" => {
                    let values = header.first().and_then(|subject| self.literal(env, subject));
                    let (Some(Literal::Array(items)), 2..=3) = (values, header.len()) else {
                        self.unresolved_statement(env, statement, "the loop's values are computed", group);
                        continue;
                    };
                    let variable = |expr: &Expr| match &expr.kind {
                        ExprKind::Variable(name) => Some(name.clone()),
                        _ => None,
                    };
                    let (key, value) = match header.len() {
                        3 => (variable(&header[1]), variable(&header[2])),
                        _ => (None, variable(&header[1])),
                    };
                    for (index, (item_key, item)) in items.iter().enumerate() {
                        if let Some(value) = &value {
                            env.variables.insert(value.clone(), item.clone());
                        }
                        if let Some(key) = &key {
                            let item_key = item_key.clone().unwrap_or(Literal::Number(index.to_string()));
                            env.variables.insert(key.clone(), item_key);
                        }
                        self.run(env, body, group);
                    }
                }
                StmtKind::Loop { .. } => self.unresolved_statement(env, statement, "a loop's routes depend on its values", group),
                StmtKind::Block(body) | StmtKind::Try { body, .. } => self.run(env, body, group),
                StmtKind::Unparsed(reason) => self.unresolved_statement(env, statement, reason, group),
                _ => {}
            }
        }
    }

    /// An `if`: a branch whose condition is a literal runs or not; otherwise every branch runs, its routes recorded with
    /// the condition they are under.
    fn conditional(&mut self, env: &mut Env, branches: &[(Expr, Vec<Stmt>)], otherwise: Option<&[Stmt]>, group: &Group) {
        let mut previous: Vec<String> = Vec::new();
        for (condition, body) in branches {
            let mut under = group.clone();
            under.conditions.extend(previous.iter().map(|p| format!("if !({p})")));
            match self.literal(env, condition) {
                Some(Literal::Bool(true)) => return self.run(env, body, &under),
                Some(Literal::Bool(false)) => continue,
                _ => {}
            }
            let text = env.text(condition);
            under.conditions.push(format!("if ({text})"));
            self.run(env, body, &under);
            previous.push(text);
        }
        if let Some(otherwise) = otherwise {
            let mut under = group.clone();
            under.conditions.extend(previous.iter().map(|p| format!("if !({p})")));
            self.run(env, otherwise, &under);
        }
    }

    fn expr(&mut self, env: &mut Env, expr: &Expr, group: &Group) {
        match &expr.kind {
            ExprKind::Assign { target, value, .. } => {
                if let ExprKind::Variable(name) = &target.kind {
                    match self.literal(env, value) {
                        Some(literal) => {
                            env.variables.insert(name.clone(), literal);
                            return;
                        }
                        None => {
                            env.variables.remove(name);
                        }
                    }
                }
                if matches!(value.kind, ExprKind::Call { .. }) {
                    self.expr(env, value, group);
                }
            }
            ExprKind::Unary { op, operand } if op.starts_with("require") || op.starts_with("include") => {
                match self.string(env, Some(operand)) {
                    Some(path) => self.file(&path, group, true, Some((env, expr))),
                    None => self.unresolved(env, expr, "the included file's path is computed", group),
                }
            }
            ExprKind::Call { .. } => match chain(expr) {
                Some(calls) => self.call(env, &calls, expr, group),
                None => self.unresolved(env, expr, "not a route declaration", group),
            },
            ExprKind::Closure(_) | ExprKind::Other => {}
            _ => self.unresolved(env, expr, "not a route declaration", group),
        }
    }

    fn call(&mut self, env: &mut Env, calls: &Chain, expr: &Expr, group: &Group) {
        match calls.root {
            Root::Static(class) if env.names.is(class, ROUTE) => self.route_chain(env, calls, expr, group),
            // A route file Laravel includes with `$router` in scope, or a provider's router.
            Root::Variable("router") => self.route_chain(env, calls, expr, group),
            Root::Variable("this") if calls.links.len() == 1 => {
                let link = calls.links[0];
                match link.name.to_ascii_lowercase().as_str() {
                    // A provider's `$this->routes(function () { ... })`.
                    "routes" => match link.args.first().map(|a| &a.value.kind) {
                        Some(ExprKind::Closure(function)) => self.run(env, &function.body, group),
                        _ => self.unresolved(env, expr, "the routes callback isn't a closure", group),
                    },
                    "loadroutesfrom" => match self.string(env, link.args.first().map(|a| &a.value)) {
                        Some(path) => self.file(&path, group, true, Some((env, expr))),
                        None => self.unresolved(env, expr, "the route file's path is computed", group),
                    },
                    name if link.args.is_empty() && self.method(env, name, group) => {}
                    _ => self.unresolved(env, expr, "calls a method Projections doesn't follow", group),
                }
            }
            Root::Static(class) if class.trim_start_matches('\\').eq_ignore_ascii_case("Auth") => {
                self.unresolved(env, expr, "adds a package's routes, which aren't expanded", group)
            }
            Root::Static(class)
                if ["Broadcast", "Volt", "Folio", "Livewire", "Fortify", "Passport", "Sanctum"]
                    .iter()
                    .any(|c| class.trim_start_matches('\\').eq_ignore_ascii_case(c)) =>
            {
                self.unresolved(env, expr, "adds a package's routes, which aren't expanded", group)
            }
            // What a provider configures besides routes: rate limiters, gates, views, its parent's boot.
            Root::Static(class) if NOT_ROUTES.iter().any(|c| class.trim_start_matches('\\').eq_ignore_ascii_case(c)) => {}
            _ => self.unresolved(env, expr, "not a route declaration", group),
        }
    }

    /// A list attribute's values: `middleware('auth')`, `middleware(['auth', 'verified'])`.
    fn list(&mut self, env: &Env, link: &Link, expr: &Expr, group: &Group, what: &str) -> Option<Vec<String>> {
        let values = self.strings(env, link);
        if values.is_none() {
            self.unresolved(env, expr, &format!("the {what} is computed"), group);
        }
        values
    }

    /// `Route::...` chains: attributes, then a group, a route or a resource and its modifiers.
    fn route_chain(&mut self, env: &mut Env, calls: &Chain, expr: &Expr, group: &Group) {
        let mut attributes = Group::default();
        for (index, link) in calls.links.iter().enumerate() {
            let rest = &calls.links[index + 1..];
            let method = link.name.to_ascii_lowercase();
            let first = link.args.first().map(|a| &a.value);
            match method.as_str() {
                "prefix" => match self.string(env, first) {
                    Some(prefix) => attributes.prefix = join_paths(&attributes.prefix, &prefix),
                    None => return self.unresolved(env, expr, "the prefix is computed", group),
                },
                "name" | "as" => match self.string(env, first) {
                    Some(name) => attributes.name.push_str(&name),
                    None => return self.unresolved(env, expr, "the name is computed", group),
                },
                "middleware" => match self.list(env, link, expr, group, "middleware") {
                    Some(middleware) => attributes.middleware.extend(middleware),
                    None => return,
                },
                "withoutmiddleware" => match self.list(env, link, expr, group, "middleware") {
                    Some(middleware) => attributes.without_middleware.extend(middleware),
                    None => return,
                },
                "controller" | "namespace" | "domain" => match self.string(env, first) {
                    Some(value) => {
                        let value = value.trim_start_matches('\\').to_owned();
                        match method.as_str() {
                            "controller" => attributes.controller = Some(value),
                            "namespace" => attributes.namespace = Some(value),
                            _ => attributes.domain = Some(value),
                        }
                    }
                    None => return self.unresolved(env, expr, &format!("the {method} is computed"), group),
                },
                "where" => match first.and_then(|f| self.literal(env, f)) {
                    Some(Literal::Array(items)) => {
                        for (key, value) in items {
                            if let (Some(key), Some(value)) = (key.and_then(|k| k.to_text()), value.to_text()) {
                                attributes.wheres.insert(key, value);
                            }
                        }
                    }
                    _ => return self.unresolved(env, expr, "the constraints are computed", group),
                },
                "scopebindings" => attributes.scope_bindings = Some(true),
                "withoutscopedbindings" => attributes.scope_bindings = Some(false),
                "missing" => {}
                "group" => return self.group(env, link, &attributes, expr, group),
                "get" | "post" | "put" | "patch" | "delete" | "options" | "any" | "match" | "view" | "redirect" | "permanentredirect"
                | "fallback" => {
                    let under = group.merge(&attributes);
                    match self.route(env, &method, link, &under) {
                        Ok(mut route) => {
                            self.modify_route(env, &mut route, rest, &under);
                            self.out.routes.push(route);
                        }
                        Err(reason) => self.unresolved(env, expr, &reason, group),
                    }
                    return;
                }
                "resource" | "apiresource" | "singleton" | "apisingleton" => {
                    let under = group.merge(&attributes);
                    let args = bind(link.args, &["name", "controller", "options"]).unwrap_or_default();
                    let (Some(name), Some(controller)) = (
                        self.string(env, args.first().copied().flatten()),
                        self.string(env, args.get(1).copied().flatten()),
                    ) else {
                        return self.unresolved(env, expr, "the resource or its controller is computed", group);
                    };
                    let mut resource = Resource {
                        name,
                        controller: self.qualify(&controller, &under),
                        api: method.starts_with("api"),
                        singleton: method.ends_with("singleton"),
                        ..Resource::default()
                    };
                    if let Some(options) = args.get(2).copied().flatten() {
                        self.resource_options(env, &mut resource, options, expr, group);
                    }
                    self.modify_resource(env, &mut resource, rest, &under);
                    let routes = resources::expand(&resource, &under, env.path, expr.line);
                    self.out.routes.extend(routes);
                    return;
                }
                "resources" | "apiresources" | "singletons" | "apisingletons" => {
                    let under = group.merge(&attributes);
                    let Some(Literal::Array(items)) = first.and_then(|f| self.literal(env, f)) else {
                        return self.unresolved(env, expr, "the resources are computed", group);
                    };
                    for (name, controller) in items {
                        let (Some(name), Some(controller)) = (name.and_then(|n| n.to_text()), controller.to_text()) else {
                            continue;
                        };
                        let mut resource = Resource {
                            name,
                            controller: self.qualify(&controller, &under),
                            api: method.starts_with("api"),
                            singleton: method.ends_with("singletons"),
                            ..Resource::default()
                        };
                        if let Some(options) = link.args.get(1).map(|a| &a.value) {
                            self.resource_options(env, &mut resource, options, expr, group);
                        }
                        self.out.routes.extend(resources::expand(&resource, &under, env.path, expr.line));
                    }
                    return;
                }
                "pattern" => {
                    let args = bind(link.args, &["key", "pattern"]).unwrap_or_default();
                    match (
                        self.string(env, args.first().copied().flatten()),
                        self.string(env, args.get(1).copied().flatten()),
                    ) {
                        (Some(key), Some(pattern)) => {
                            self.patterns.insert(key, pattern);
                        }
                        _ => self.unresolved(env, expr, "the pattern is computed", group),
                    }
                    return;
                }
                "patterns" => {
                    match first.and_then(|f| self.literal(env, f)) {
                        Some(Literal::Array(items)) => {
                            for (key, value) in items {
                                if let (Some(key), Some(value)) = (key.and_then(|k| k.to_text()), value.to_text()) {
                                    self.patterns.insert(key, value);
                                }
                            }
                        }
                        _ => self.unresolved(env, expr, "the patterns are computed", group),
                    }
                    return;
                }
                "middlewaregroup" | "pushmiddlewaretogroup" | "prependmiddlewaretogroup" | "aliasmiddleware" => {
                    let args = bind(link.args, &["name", "middleware"]).unwrap_or_default();
                    let name = self.string(env, args.first().copied().flatten());
                    let values = args
                        .get(1)
                        .copied()
                        .flatten()
                        .and_then(|v| self.literal(env, v))
                        .and_then(|v| v.strings());
                    let (Some(name), Some(values)) = (name, values) else {
                        return self.unresolved(env, expr, "the middleware is computed", group);
                    };
                    let (role, entries) = match method.as_str() {
                        "aliasmiddleware" => ("alias", values),
                        "middlewaregroup" => ("group", values),
                        "pushmiddlewaretogroup" => ("group", values.iter().map(|v| format!("append {v}")).collect()),
                        _ => ("group", values.iter().map(|v| format!("prepend {v}")).collect()),
                    };
                    self.out.middleware.add(role, &name, entries, env.path, expr.line);
                    return;
                }
                // Bindings and macros change how routes resolve their parameters, not the routes.
                "bind" | "model" | "macro" | "substitutebindings" | "middlewarepriority" => return,
                _ => return self.unresolved(env, expr, "a Route method Projections doesn't expand", group),
            }
        }
    }

    /// `->group(...)`: a closure run, or a file read, in the group's attributes; `Route::group([...], ...)` takes them
    /// as an array first.
    fn group(&mut self, env: &mut Env, link: &Link, attributes: &Group, expr: &Expr, group: &Group) {
        let mut attributes = attributes.clone();
        let callback = match link.args {
            [options, callback] => {
                match self.literal(env, &options.value) {
                    Some(options @ Literal::Array(_)) => self.group_options(&options, &mut attributes),
                    _ => return self.unresolved(env, expr, "the group's attributes are computed", group),
                }
                &callback.value
            }
            [callback] => &callback.value,
            _ => return self.unresolved(env, expr, "the group's arguments are spread", group),
        };
        let under = group.merge(&attributes);
        match &callback.kind {
            ExprKind::Closure(function) => {
                let saved = env.variables.clone();
                self.run(env, &function.body, &under);
                env.variables = saved;
            }
            _ => match self.string(env, Some(callback)) {
                Some(path) => self.file(&path, &under, true, Some((env, expr))),
                None => self.unresolved(env, expr, "the group's routes are computed", group),
            },
        }
    }

    /// `Route::group()`'s array of attributes.
    fn group_options(&self, options: &Literal, attributes: &mut Group) {
        let text = |key: &str| options.get(key).and_then(Literal::to_text);
        if let Some(prefix) = text("prefix") {
            attributes.prefix = join_paths(&attributes.prefix, &prefix);
        }
        if let Some(name) = text("as") {
            attributes.name.push_str(&name);
        }
        if let Some(middleware) = options.get("middleware").and_then(Literal::strings) {
            attributes.middleware.extend(middleware);
        }
        if let Some(middleware) = options.get("excluded_middleware").and_then(Literal::strings) {
            attributes.without_middleware.extend(middleware);
        }
        if let Some(namespace) = text("namespace") {
            attributes.namespace = Some(namespace);
        }
        if let Some(domain) = text("domain") {
            attributes.domain = Some(domain);
        }
        if let Some(controller) = text("controller") {
            attributes.controller = Some(controller);
        }
        if let Some(Literal::Array(wheres)) = options.get("where") {
            for (key, value) in wheres {
                if let (Some(key), Some(value)) = (key.as_ref().and_then(Literal::to_text), value.to_text()) {
                    attributes.wheres.insert(key, value);
                }
            }
        }
    }

    /// A controller class named in a group with a namespace: `Admin\UserController` in `App\Http\Controllers`.
    fn qualify(&self, class: &str, group: &Group) -> String {
        match (&group.namespace, class.strip_prefix('\\')) {
            (_, Some(absolute)) => absolute.to_owned(),
            (Some(namespace), None) if !class.starts_with(namespace.as_str()) => format!("{namespace}\\{class}"),
            _ => class.to_owned(),
        }
    }

    /// What a route's action argument runs.
    fn action(&self, env: &Env, expr: Option<&Expr>, group: &Group) -> Action {
        let Some(expr) = expr else {
            return match &group.controller {
                Some(controller) => Action::Controller {
                    class: controller.clone(),
                    method: None,
                },
                None => Action::Unknown("no action".into()),
            };
        };
        if let ExprKind::Closure(_) = expr.kind {
            return Action::Closure;
        }
        let class_constant = matches!(&expr.kind, ExprKind::ClassConstant { name, .. } if name.eq_ignore_ascii_case("class"));
        match self.literal(env, expr) {
            Some(Literal::String(text)) if text.contains('@') => {
                let (class, method) = text.split_once('@').unwrap_or_default();
                Action::Controller {
                    class: self.qualify(class, group),
                    method: Some(method.to_owned()),
                }
            }
            Some(Literal::String(class)) if class_constant => Action::Controller { class, method: None },
            Some(Literal::String(method)) if group.controller.is_some() => Action::Controller {
                class: self.qualify(group.controller.as_deref().unwrap_or_default(), group),
                method: Some(method),
            },
            Some(Literal::String(class)) => Action::Controller {
                class: self.qualify(&class, group),
                method: None,
            },
            Some(array @ Literal::Array(_)) => {
                if let Some(uses) = array.get("uses").and_then(Literal::to_text) {
                    let (class, method) = uses.split_once('@').map_or((uses.as_str(), None), |(c, m)| (c, Some(m)));
                    return Action::Controller {
                        class: self.qualify(class, group),
                        method: method.map(str::to_owned),
                    };
                }
                match array.strings().as_deref() {
                    Some([class, method]) => Action::Controller {
                        class: class.trim_start_matches('\\').to_owned(),
                        method: Some(method.clone()),
                    },
                    Some([class]) => Action::Controller {
                        class: class.trim_start_matches('\\').to_owned(),
                        method: None,
                    },
                    _ => Action::Unknown(env.text(expr)),
                }
            }
            _ => Action::Unknown(env.text(expr)),
        }
    }

    /// A route declared by `method` (`get`, `match`, `view`, `redirect`, `fallback`, ...) under `group`.
    fn route(&self, env: &Env, method: &str, link: &Link, group: &Group) -> Result<Route, String> {
        let params: &[&str] = match method {
            "match" => &["methods", "uri", "action"],
            "view" => &["uri", "view", "data", "status", "headers"],
            "redirect" | "permanentredirect" => &["uri", "destination", "status"],
            "fallback" => &["action"],
            _ => &["uri", "action"],
        };
        let args = bind(link.args, params).ok_or("its arguments are spread or misnamed")?;
        let at = |name: &str| params.iter().position(|p| *p == name).and_then(|i| args[i]);
        let uri = match method {
            "fallback" => "{fallback}".to_owned(),
            _ => self.string(env, at("uri")).ok_or("the path is computed")?,
        };
        let get = || vec!["GET".to_owned(), "HEAD".to_owned()];
        let verbs = match method {
            "match" => {
                let mut verbs: Vec<String> = at("methods")
                    .and_then(|m| self.literal(env, m))
                    .and_then(|m| m.strings())
                    .ok_or("the methods are computed")?
                    .iter()
                    .map(|v| v.to_ascii_uppercase())
                    .collect();
                if verbs.iter().any(|v| v == "GET") && !verbs.iter().any(|v| v == "HEAD") {
                    let at = verbs.iter().position(|v| v == "GET").unwrap_or(0);
                    verbs.insert(at + 1, "HEAD".into());
                }
                verbs
            }
            "get" | "view" | "fallback" => get(),
            "any" | "redirect" | "permanentredirect" => vec!["ANY".to_owned()],
            other => vec![other.to_ascii_uppercase()],
        };
        let action = match method {
            "view" => Action::View(self.string(env, at("view")).ok_or("the view is computed")?),
            "redirect" | "permanentredirect" => Action::Redirect {
                to: self.string(env, at("destination")).ok_or("the destination is computed")?,
                status: match (method, at("status")) {
                    ("permanentredirect", _) => PERMANENT_REDIRECT_STATUS.to_owned(),
                    (_, Some(status)) => self.string(env, Some(status)).ok_or("the status is computed")?,
                    (_, None) => REDIRECT_STATUS.to_owned(),
                },
            },
            _ => self.action(env, at("action"), group),
        };
        let mut route = Route::new(verbs, &uri, action, group, env.path, link.expr.line);
        if method == "fallback" {
            route.wheres.insert("fallback".into(), ".*".into());
            route.options.push("fallback".into());
        }
        Ok(route)
    }

    /// Parameter names a `where*` helper constrains: one or a list.
    fn parameters(&self, env: &Env, expr: Option<&Expr>) -> Option<Vec<String>> {
        self.literal(env, expr?)?.strings()
    }

    /// The modifiers chained after a route: `->name()`, `->middleware()`, `->where()`, ...
    fn modify_route(&mut self, env: &Env, route: &mut Route, links: &[Link], group: &Group) {
        for link in links {
            let method = link.name.to_ascii_lowercase();
            let first = link.args.first().map(|a| &a.value);
            let second = link.args.get(1).map(|a| &a.value);
            let pattern = match method.as_str() {
                "wherenumber" => Some("[0-9]+".to_owned()),
                "wherealpha" => Some("[a-zA-Z]+".to_owned()),
                "wherealphanumeric" => Some("[a-zA-Z0-9]+".to_owned()),
                "whereuuid" => Some(UUID_PATTERN.to_owned()),
                "whereulid" => Some(ULID_PATTERN.to_owned()),
                "wherein" => second
                    .and_then(|values| self.literal(env, values))
                    .and_then(|values| values.strings())
                    .map(|values| values.join("|")),
                _ => None,
            };
            if method.starts_with("where") && method != "where" {
                match (self.parameters(env, first), pattern) {
                    (Some(parameters), Some(pattern)) => {
                        for parameter in parameters {
                            route.wheres.insert(parameter, pattern.clone());
                        }
                    }
                    _ => self.unresolved(env, link.expr, "the constraint is computed", group),
                }
                continue;
            }
            match method.as_str() {
                "name" | "as" => match self.string(env, first) {
                    Some(name) => route.add_name(&name),
                    None => self.unresolved(env, link.expr, "the route name is computed", group),
                },
                "middleware" => match self.strings(env, link) {
                    Some(middleware) => route.middleware.extend(middleware),
                    None => self.unresolved(env, link.expr, "the middleware is computed", group),
                },
                "withoutmiddleware" => match self.strings(env, link) {
                    Some(middleware) => route.without_middleware.extend(middleware),
                    None => self.unresolved(env, link.expr, "the middleware is computed", group),
                },
                "where" => match first.and_then(|f| self.literal(env, f)) {
                    Some(Literal::Array(items)) => {
                        for (key, value) in items {
                            if let (Some(key), Some(value)) = (key.and_then(|k| k.to_text()), value.to_text()) {
                                route.wheres.insert(key, value);
                            }
                        }
                    }
                    Some(name) => match (name.to_text(), self.string(env, second)) {
                        (Some(name), Some(pattern)) => {
                            route.wheres.insert(name, pattern);
                        }
                        _ => self.unresolved(env, link.expr, "the constraint is computed", group),
                    },
                    None => self.unresolved(env, link.expr, "the constraint is computed", group),
                },
                "domain" => match self.string(env, first) {
                    Some(domain) => route.domain = Some(domain),
                    None => self.unresolved(env, link.expr, "the domain is computed", group),
                },
                "prefix" => match self.string(env, first) {
                    Some(prefix) => route.path = format!("/{}", join_paths(&prefix, &route.path)),
                    None => self.unresolved(env, link.expr, "the prefix is computed", group),
                },
                // `->can('update', 'post')` is the `can:update,post` middleware.
                "can" => {
                    let ability = self.string(env, first);
                    let models = match second {
                        Some(models) => self.literal(env, models).and_then(|m| m.strings()),
                        None => Some(Vec::new()),
                    };
                    match (ability, models) {
                        (Some(ability), Some(models)) => {
                            let mut parts = vec![ability];
                            parts.extend(models);
                            route.middleware.push(format!("can:{}", parts.join(",")));
                        }
                        _ => self.unresolved(env, link.expr, "the ability is computed", group),
                    }
                }
                "defaults" => {
                    let value = second.and_then(|v| self.literal(env, v)).map(|v| v.display());
                    match (self.string(env, first), value) {
                        (Some(key), Some(value)) => route.options.push(format!("defaults({key}, {value})")),
                        _ => self.unresolved(env, link.expr, "the default is computed", group),
                    }
                }
                "scopebindings" | "withoutscopedbindings" | "withtrashed" | "block" | "fallback" | "missing" | "lock" => {
                    let option = match method.as_str() {
                        "scopebindings" => "scopeBindings",
                        "withoutscopedbindings" => "withoutScopedBindings",
                        "withtrashed" => "withTrashed",
                        other => other,
                    };
                    if !route.options.iter().any(|o| o == option) {
                        route.options.push(option.to_owned());
                    }
                }
                _ => self.unresolved(env, link.expr, "a route modifier Projections doesn't apply", group),
            }
        }
    }

    /// A resource's options array: `['only' => [...], 'names' => [...], 'parameters' => [...]]`.
    fn resource_options(&mut self, env: &Env, resource: &mut Resource, options: &Expr, expr: &Expr, group: &Group) {
        let Some(options) = self.literal(env, options) else {
            return self.unresolved(env, expr, "the resource's options are computed", group);
        };
        if let Some(only) = options.get("only").and_then(Literal::strings) {
            resource.only = Some(only);
        }
        if let Some(except) = options.get("except").and_then(Literal::strings) {
            resource.except = except;
        }
        if let Some(names) = options.get("names") {
            resource.names = names_of(names);
        }
        if let Some(Literal::Array(parameters)) = options.get("parameters") {
            for (key, value) in parameters {
                if let (Some(key), Some(value)) = (key.as_ref().and_then(Literal::to_text), value.to_text()) {
                    resource.parameters.insert(key, value);
                }
            }
        }
        if let Some(middleware) = options.get("middleware").and_then(Literal::strings) {
            resource.middleware.extend(middleware);
        }
        if options.get("shallow") == Some(&Literal::Bool(true)) {
            resource.shallow = true;
        }
    }

    /// The modifiers chained after a resource: `->only()`, `->except()`, `->names()`, `->parameters()`, ...
    fn modify_resource(&mut self, env: &Env, resource: &mut Resource, links: &[Link], group: &Group) {
        for link in links {
            let method = link.name.to_ascii_lowercase();
            let first = link.args.first().map(|a| &a.value);
            let second = link.args.get(1).map(|a| &a.value);
            let strings = self.strings(env, link);
            let applied = match method.as_str() {
                "only" => strings.map(|s| resource.only = Some(s)).is_some(),
                "except" => strings.map(|s| resource.except = s).is_some(),
                "middleware" => strings.map(|s| resource.middleware.extend(s)).is_some(),
                "withoutmiddleware" => strings.map(|s| resource.without_middleware.extend(s)).is_some(),
                "middlewarefor" | "withoutmiddlewarefor" => {
                    let actions = first.and_then(|f| self.literal(env, f)).and_then(|f| f.strings());
                    let middleware = second.and_then(|s| self.literal(env, s)).and_then(|s| s.strings());
                    match (actions, middleware) {
                        (Some(actions), Some(middleware)) if method == "middlewarefor" => {
                            resource.middleware_for.push((actions, middleware));
                            true
                        }
                        (Some(_), Some(middleware)) => {
                            resource.options.push(format!("withoutMiddlewareFor({})", middleware.join(", ")));
                            true
                        }
                        _ => false,
                    }
                }
                "names" => first
                    .and_then(|f| self.literal(env, f))
                    .map(|n| resource.names = names_of(&n))
                    .is_some(),
                "name" => match (self.string(env, first), self.string(env, second)) {
                    (Some(action), Some(name)) => {
                        let mut names = match std::mem::take(&mut resource.names) {
                            ResourceNames::Each(names) => names,
                            _ => BTreeMap::new(),
                        };
                        names.insert(action, name);
                        resource.names = ResourceNames::Each(names);
                        true
                    }
                    _ => false,
                },
                "parameters" => match first.and_then(|f| self.literal(env, f)) {
                    Some(Literal::Array(items)) => {
                        for (key, value) in items {
                            if let (Some(key), Some(value)) = (key.and_then(|k| k.to_text()), value.to_text()) {
                                resource.parameters.insert(key, value);
                            }
                        }
                        true
                    }
                    _ => false,
                },
                "parameter" => match (self.string(env, first), self.string(env, second)) {
                    (Some(resource_name), Some(parameter)) => {
                        resource.parameters.insert(resource_name, parameter);
                        true
                    }
                    _ => false,
                },
                "scoped" => {
                    match first.map(|f| self.literal(env, f)) {
                        Some(Some(Literal::Array(items))) => {
                            for (key, value) in items {
                                if let (Some(key), Some(value)) = (key.and_then(|k| k.to_text()), value.to_text()) {
                                    resource.scoped.insert(key, value);
                                }
                            }
                        }
                        Some(_) => return self.unresolved(env, link.expr, "the scoped fields are computed", group),
                        None => {}
                    }
                    resource.options.push("scopeBindings".into());
                    true
                }
                "where" => match first.and_then(|f| self.literal(env, f)) {
                    Some(Literal::Array(items)) => {
                        for (key, value) in items {
                            if let (Some(key), Some(value)) = (key.and_then(|k| k.to_text()), value.to_text()) {
                                resource.wheres.insert(key, value);
                            }
                        }
                        true
                    }
                    _ => false,
                },
                "shallow" => {
                    resource.shallow = first.is_none_or(|f| self.literal(env, f) != Some(Literal::Bool(false)));
                    true
                }
                "creatable" => {
                    resource.creatable = true;
                    true
                }
                "destroyable" => {
                    resource.destroyable = true;
                    true
                }
                "withtrashed" | "missing" => {
                    let option = if method == "withtrashed" { "withTrashed" } else { "missing" };
                    resource.options.push(option.into());
                    true
                }
                _ => {
                    self.unresolved(env, link.expr, "a resource modifier Projections doesn't apply", group);
                    continue;
                }
            };
            if !applied {
                self.unresolved(env, link.expr, "the resource modifier's arguments are computed", group);
            }
        }
    }

    /// The application's global patterns, applied to the parameters of routes that don't constrain them.
    pub fn finish(mut self) -> Read {
        for route in &mut self.out.routes {
            for parameter in route.parameters() {
                if let Some(pattern) = self.patterns.get(&parameter) {
                    route.wheres.entry(parameter).or_insert_with(|| pattern.clone());
                }
            }
        }
        self.out
    }
}

/// A resource's `names`: one base name, or a name per action.
fn names_of(names: &Literal) -> ResourceNames {
    match names {
        Literal::Array(items) => ResourceNames::Each(
            items
                .iter()
                .filter_map(|(key, value)| Some((key.as_ref()?.to_text()?, value.to_text()?)))
                .collect(),
        ),
        other => other.to_text().map_or(ResourceNames::Default, ResourceNames::Base),
    }
}

/// A class's properties with literal defaults, and its methods by lowercase name.
pub type Members<'s> = (BTreeMap<String, Literal>, BTreeMap<String, &'s Function>);

/// The class a provider or bootstrap file declares, its properties with literal defaults and its methods.
pub fn class_members<'s>(statements: &'s [Stmt], router: &Router, env: &Env) -> Option<Members<'s>> {
    let class = statements.iter().find_map(|s| match &s.kind {
        StmtKind::Class(class) => Some(class),
        StmtKind::Namespace { body: Some(body), .. } => body.iter().find_map(|s| match &s.kind {
            StmtKind::Class(class) => Some(class),
            _ => None,
        }),
        _ => None,
    })?;
    let (mut properties, mut methods) = (BTreeMap::new(), BTreeMap::new());
    for member in &class.members {
        match member {
            Member::Property {
                name,
                default: Some(default),
                ..
            } => {
                if let Some(value) = router.literal(env, default) {
                    properties.insert(name.clone(), value);
                }
            }
            Member::Method { function, .. } => {
                if let Some(name) = &function.name {
                    methods.insert(name.to_ascii_lowercase(), function);
                }
            }
            _ => {}
        }
    }
    Some((properties, methods))
}
