//! A Blueprint callback (`function (Blueprint $table) { ... }`) applied to its table: the columns it adds or
//! changes with their modifiers, the indexes and foreign keys it adds, and what it drops and renames.

use crate::columns::{self, Value as Arg};
use crate::migration::Reader;
use crate::state::{Column, ForeignKey, Index, Origin, State, Table, index_name};
use projections_extractor_php_support::laravel::plural;
use projections_extractor_php_support::{Expr, ExprKind, Function, Link, Literal, Root, Stmt, StmtKind, bind, chain};
use serde_json::{Value, json};

/// What the callback does to the table as a whole, applied once it has run.
#[derive(Default)]
struct Effects {
    drop: bool,
    rename: Option<String>,
}

/// Runs the callback `function`, whose Blueprint is `$variable`, on table `name`: a new one when `create`.
#[allow(clippy::too_many_arguments)]
pub fn apply(
    reader: &mut Reader,
    state: &mut State,
    connection: &str,
    name: &str,
    create: bool,
    function: &Function,
    variable: &str,
    origin: &Origin,
) {
    let (mut table, at) = if create {
        (Table::new(name, connection, origin.clone()), None)
    } else {
        state.table_for_change(connection, name, origin);
        let index = state.find(connection, name).unwrap_or_default();
        (state.tables.remove(index), Some(index))
    };
    let mut effects = Effects::default();
    let saved = reader.variables.clone();
    run(reader, state, &mut table, variable, &function.body, &mut effects);
    reader.variables = saved;
    if effects.drop {
        return;
    }
    if let Some(to) = effects.rename {
        let from = table.name.clone();
        table.name = to.clone();
        for other in state.tables.iter_mut().filter(|t| t.connection == connection) {
            for key in &mut other.foreign_keys {
                if key.on.as_deref().is_some_and(|on| on.eq_ignore_ascii_case(&from)) {
                    key.on = Some(to.clone());
                }
            }
        }
    }
    match at {
        Some(index) => state.tables.insert(index.min(state.tables.len()), table),
        None => state.create(table),
    }
}

fn run(reader: &mut Reader, state: &mut State, table: &mut Table, variable: &str, body: &[Stmt], effects: &mut Effects) {
    for statement in body {
        match &statement.kind {
            StmtKind::Expr(expr) => command(reader, state, table, variable, expr, effects),
            StmtKind::If { branches, otherwise } => {
                let mut taken = None;
                for (condition, branch) in branches {
                    match reader.condition(state, Some(table), condition) {
                        Some(true) => {
                            taken = Some(Some(branch.as_slice()));
                            break;
                        }
                        Some(false) => {}
                        None => {
                            reader.unresolved(state, condition, "the condition depends on more than the schema");
                            taken = Some(None);
                            break;
                        }
                    }
                }
                match taken {
                    Some(Some(branch)) => run(reader, state, table, variable, branch, effects),
                    Some(None) => {}
                    None => {
                        if let Some(otherwise) = otherwise {
                            run(reader, state, table, variable, otherwise, effects);
                        }
                    }
                }
            }
            StmtKind::Block(inner) | StmtKind::Try { body: inner, .. } => run(reader, state, table, variable, inner, effects),
            StmtKind::Return(_) => return,
            StmtKind::Loop { header, .. } => {
                let quoted = header.first().map_or_else(|| statement_expr(statement), Clone::clone);
                reader.unresolved(state, &quoted, "a loop's changes depend on its values")
            }
            StmtKind::Unparsed(reason) => {
                let quoted = statement_expr(statement);
                reader.unresolved(state, &quoted, reason)
            }
            _ => {}
        }
    }
}

/// A statement as an expression spanning it, to quote.
fn statement_expr(statement: &Stmt) -> Expr {
    Expr {
        kind: ExprKind::Other,
        line: statement.line,
        span: statement.span.clone(),
    }
}

/// An argument as a column method reads it.
fn argument(reader: &Reader, expr: Option<&Expr>) -> Result<Arg, String> {
    let Some(expr) = expr else {
        return Ok(Arg::Absent);
    };
    match reader.literal(expr) {
        Some(Literal::Bool(value)) => Ok(Arg::Bool(value)),
        Some(Literal::Null) => Ok(Arg::Absent),
        Some(literal @ Literal::Array(_)) => literal.strings().map(Arg::Texts).ok_or_else(|| "an argument is computed".into()),
        Some(literal) => literal.to_text().map(Arg::Text).ok_or_else(|| "an argument is computed".into()),
        None => Err("an argument is computed".into()),
    }
}

/// A column default: a literal value, or a raw expression's SQL (`DB::raw('CURRENT_TIMESTAMP')`), or the expression
/// as written (an enum case).
fn default_value(reader: &Reader, expr: &Expr) -> (Value, bool) {
    if let Some(literal) = reader.literal(expr) {
        return (json_value(&literal), false);
    }
    let raw = match &expr.kind {
        ExprKind::Call { args, .. } | ExprKind::New { args, .. }
            if reader.text(expr).starts_with("DB::raw") || reader.text(expr).starts_with("new Expression") =>
        {
            args.first().and_then(|a| reader.string(Some(&a.value)))
        }
        _ => None,
    };
    (json!(raw.unwrap_or_else(|| reader.text(expr))), true)
}

fn json_value(literal: &Literal) -> Value {
    match literal {
        Literal::String(value) => json!(value),
        Literal::Number(number) => number
            .parse::<i64>()
            .map(Value::from)
            .or_else(|_| number.parse::<f64>().map(Value::from))
            .unwrap_or_else(|_| json!(number)),
        Literal::Bool(value) => json!(value),
        Literal::Null => Value::Null,
        Literal::Array(_) => json!(literal.display()),
    }
}

fn command(reader: &mut Reader, state: &mut State, table: &mut Table, variable: &str, expr: &Expr, effects: &mut Effects) {
    if let ExprKind::Assign { target, value, .. } = &expr.kind {
        match &target.kind {
            ExprKind::Property { receiver, name, .. } if matches!(&receiver.kind, ExprKind::Variable(v) if v == variable) => {
                match reader.literal(value) {
                    Some(literal) => {
                        table.options.insert(name.clone(), json_value(&literal));
                    }
                    None => reader.unresolved(state, expr, "the table option is computed"),
                }
            }
            ExprKind::Variable(name) => match reader.literal(value) {
                Some(value) => {
                    reader.variables.insert(name.clone(), value);
                }
                None => {
                    reader.variables.remove(name);
                }
            },
            _ => reader.unresolved(state, expr, "not a Blueprint call"),
        }
        return;
    }
    let Some(calls) = chain(expr) else {
        return reader.unresolved(state, expr, "not a Blueprint call");
    };
    if !matches!(calls.root, Root::Variable(v) if v == variable) {
        return reader.unresolved(state, expr, "not a Blueprint call");
    }
    let origin = reader.origin(expr.line);
    let first = calls.links[0];
    let method = first.name.to_ascii_lowercase();
    if let Some(params) = columns::params(&method) {
        return column(reader, state, table, &calls.links, params, expr, &origin);
    }
    let fail = |reader: &Reader, state: &mut State, reason: &str| reader.unresolved(state, expr, reason);
    match method.as_str() {
        "primary" | "unique" | "index" | "fulltext" | "spatialindex" | "rawindex" => {
            let params: &[&str] = if method == "rawindex" {
                &["expression", "name"]
            } else {
                &["columns", "name", "algorithm"]
            };
            let Some(args) = bind(first.args, params) else {
                return fail(reader, state, "its arguments are spread");
            };
            let kind = match method.as_str() {
                "fulltext" => "fulltext",
                "spatialindex" => "spatial",
                "rawindex" => "index",
                "primary" => "primary",
                "unique" => "unique",
                _ => "index",
            };
            let mut options = serde_json::Map::new();
            let columns = if method == "rawindex" {
                let Some(expression) = reader.string(args[0]) else {
                    return fail(reader, state, "the index expression is computed");
                };
                options.insert("expression".into(), json!(expression));
                Vec::new()
            } else {
                let Some(columns) = reader.strings(args[0]) else {
                    return fail(reader, state, "the indexed columns are computed");
                };
                columns
            };
            if let Some(algorithm) = args.get(2).copied().flatten() {
                match reader.string(Some(algorithm)) {
                    Some(algorithm) => {
                        options.insert("algorithm".into(), json!(algorithm));
                    }
                    None => return fail(reader, state, "the index algorithm is computed"),
                }
            }
            let name = match args[1] {
                Some(name) => match reader.string(Some(name)) {
                    Some(name) => name,
                    None => return fail(reader, state, "the index name is computed"),
                },
                None if method == "rawindex" => return fail(reader, state, "a raw index needs a name"),
                None => index_name(&table.name, &columns, if kind == "spatial" { "spatialindex" } else { kind }),
            };
            for link in &calls.links[1..] {
                if let ("language", Some(language)) = (link.name, reader.string(link.args.first().map(|a| &a.value))) {
                    options.insert("language".into(), json!(language));
                }
            }
            table.add_index(Index {
                kind,
                name,
                columns,
                options,
                origin,
            });
        }
        "foreign" => {
            let Some(args) = bind(first.args, &["columns", "name"]) else {
                return fail(reader, state, "its arguments are spread");
            };
            let Some(columns) = reader.strings(args[0]) else {
                return fail(reader, state, "the key's columns are computed");
            };
            let name = match args[1] {
                Some(name) => match reader.string(Some(name)) {
                    Some(name) => name,
                    None => return fail(reader, state, "the key's name is computed"),
                },
                None => index_name(&table.name, &columns, "foreign"),
            };
            let mut key = ForeignKey {
                name,
                columns,
                on: None,
                references: Vec::new(),
                on_delete: None,
                on_update: None,
                origin,
            };
            if let Err(reason) = key_modifiers(reader, &mut key, &calls.links[1..]) {
                return fail(reader, state, &reason);
            }
            table.add_foreign_key(key);
        }
        "dropprimary" | "dropunique" | "dropindex" | "dropfulltext" | "dropspatialindex" | "dropforeign" => {
            let kind = match method.as_str() {
                "dropprimary" => "primary",
                "dropunique" => "unique",
                "dropfulltext" => "fulltext",
                "dropspatialindex" => "spatialindex",
                "dropforeign" => "foreign",
                _ => "index",
            };
            let index = first.args.first().map(|a| &a.value);
            let name = match index.map(|i| reader.literal(i)) {
                None if kind == "primary" => {
                    table.drop_primary();
                    return;
                }
                Some(Some(literal @ Literal::Array(_))) => index_name(&table.name, &literal.strings().unwrap_or_default(), kind),
                Some(Some(literal)) => match literal.to_text() {
                    Some(name) => name,
                    None => return fail(reader, state, "the index name is computed"),
                },
                _ => return fail(reader, state, "the index name is computed"),
            };
            let dropped = if kind == "foreign" {
                table.drop_foreign_key(&name)
            } else if kind == "primary" {
                table.drop_primary()
            } else {
                table.drop_index(&name)
            };
            if !dropped {
                state.notes.push(format!(
                    "{}:{} drops {name} from {}, which doesn't have it",
                    origin.source, origin.line, table.name
                ));
            }
        }
        "dropconstrainedforeignid" | "dropforeignidfor" | "dropconstrainedforeignidfor" => {
            let column = if method == "dropconstrainedforeignid" {
                reader.string(first.args.first().map(|a| &a.value))
            } else {
                let args = bind(first.args, &["model", "column"]).unwrap_or_default();
                match args.get(1).copied().flatten() {
                    Some(column) => reader.string(Some(column)),
                    None => reader
                        .string(args.first().copied().flatten())
                        .map(|model| projections_extractor_php_support::laravel::model_foreign_key(&model)),
                }
            };
            let Some(column) = column else {
                return fail(reader, state, "the column name is computed");
            };
            if method != "dropforeignidfor" {
                table.drop_foreign_key(&index_name(&table.name, std::slice::from_ref(&column), "foreign"));
            }
            drop_columns(state, table, &[column], &origin);
        }
        "dropcolumn" => {
            let mut names = Vec::new();
            for arg in first.args {
                match reader.strings(Some(&arg.value)) {
                    Some(more) if !arg.spread => names.extend(more),
                    _ => return fail(reader, state, "the column names are computed"),
                }
            }
            drop_columns(state, table, &names, &origin);
        }
        "renamecolumn" | "renameindex" => {
            let args = bind(first.args, &["from", "to"]).unwrap_or_default();
            let (Some(from), Some(to)) = (
                reader.string(args.first().copied().flatten()),
                reader.string(args.get(1).copied().flatten()),
            ) else {
                return fail(reader, state, "the names are computed");
            };
            let renamed = if method == "renamecolumn" {
                table.rename_column(&from, &to)
            } else {
                match table.indexes.iter_mut().find(|i| i.name.eq_ignore_ascii_case(&from)) {
                    Some(index) => {
                        index.name = to;
                        true
                    }
                    None => false,
                }
            };
            if !renamed {
                state.notes.push(format!(
                    "{}:{} renames {from} in {}, which doesn't have it",
                    origin.source, origin.line, table.name
                ));
            }
        }
        "dropmorphs" => {
            let args = bind(first.args, &["name", "indexName"]).unwrap_or_default();
            let Some(name) = reader.string(args.first().copied().flatten()) else {
                return fail(reader, state, "the relation name is computed");
            };
            let columns = vec![format!("{name}_type"), format!("{name}_id")];
            let index = reader
                .string(args.get(1).copied().flatten())
                .unwrap_or_else(|| index_name(&table.name, &columns, "index"));
            table.drop_index(&index);
            drop_columns(state, table, &columns, &origin);
        }
        "droptimestamps" | "droptimestampstz" | "dropdatetimes" => {
            drop_columns(state, table, &["created_at".into(), "updated_at".into()], &origin)
        }
        "dropsoftdeletes" | "dropsoftdeletestz" | "dropsoftdeletesdatetime" => {
            let column = reader
                .string(first.args.first().map(|a| &a.value))
                .unwrap_or_else(|| "deleted_at".into());
            drop_columns(state, table, &[column], &origin)
        }
        "dropremembertoken" => drop_columns(state, table, &["remember_token".into()], &origin),
        "drop" | "dropifexists" => effects.drop = true,
        "rename" => match reader.string(first.args.first().map(|a| &a.value)) {
            Some(to) => effects.rename = Some(to),
            None => fail(reader, state, "the new name is computed"),
        },
        "comment" | "engine" | "charset" | "collation" => match reader.string(first.args.first().map(|a| &a.value)) {
            Some(value) => {
                table.options.insert(method.clone(), json!(value));
            }
            None => fail(reader, state, "the table option is computed"),
        },
        "temporary" => {
            table.options.insert("temporary".into(), json!(true));
        }
        "create" => {}
        _ => fail(reader, state, "a Blueprint method Projections doesn't apply"),
    }
}

fn drop_columns(state: &mut State, table: &mut Table, names: &[String], origin: &Origin) {
    for name in names {
        if !table.drop_column(name) && !table.external {
            state.notes.push(format!(
                "{}:{} drops column {name} from {}, which doesn't have it",
                origin.source, origin.line, table.name
            ));
        }
    }
}

/// The table a foreign ID's `constrained()` references by default: the model's for `foreignIdFor`, else the column's
/// name before `_<column>`, pluralized (`user_id` references `users`).
fn constrained_table(column: &str, references: &str) -> String {
    let base = column.strip_suffix(&format!("_{references}")).unwrap_or(column);
    plural(base)
}

/// Applies a foreign key's chained calls: `references`, `on`, `onDelete`, `cascadeOnDelete` and the like.
fn key_modifiers(reader: &Reader, key: &mut ForeignKey, links: &[Link]) -> Result<(), String> {
    for link in links {
        let value = || reader.string(link.args.first().map(|a| &a.value));
        match link.name.to_ascii_lowercase().as_str() {
            "references" => {
                key.references = reader
                    .strings(link.args.first().map(|a| &a.value))
                    .ok_or("the referenced columns are computed")?
            }
            "on" => key.on = Some(value().ok_or("the referenced table is computed")?),
            "ondelete" => key.on_delete = Some(value().ok_or("the delete action is computed")?),
            "onupdate" => key.on_update = Some(value().ok_or("the update action is computed")?),
            "cascadeondelete" => key.on_delete = Some("cascade".into()),
            "restrictondelete" => key.on_delete = Some("restrict".into()),
            "nullondelete" => key.on_delete = Some("set null".into()),
            "noactionondelete" => key.on_delete = Some("no action".into()),
            "cascadeonupdate" => key.on_update = Some("cascade".into()),
            "restrictonupdate" => key.on_update = Some("restrict".into()),
            "nullonupdate" => key.on_update = Some("set null".into()),
            "noactiononupdate" => key.on_update = Some("no action".into()),
            "deferrable" | "initiallyimmediate" | "notinitiallyimmediate" | "lock" => {}
            other => return Err(format!("{other} isn't a foreign key modifier Projections applies")),
        }
    }
    Ok(())
}

fn column(reader: &mut Reader, state: &mut State, table: &mut Table, links: &[Link], params: &[&str], expr: &Expr, origin: &Origin) {
    let first = links[0];
    let method = first.name.to_ascii_lowercase();
    let Some(bound) = bind(first.args, params) else {
        return reader.unresolved(state, expr, "its arguments are spread or misnamed");
    };
    let mut args = Vec::new();
    for value in &bound {
        match argument(reader, *value) {
            Ok(arg) => args.push(arg),
            Err(reason) => return reader.unresolved(state, expr, &reason),
        }
    }
    let length = state.string_length.unwrap_or(columns::STRING_LENGTH);
    let added = match columns::added(&method, &args, length, origin) {
        Ok(added) => added,
        Err(reason) => return reader.unresolved(state, expr, &reason),
    };
    let mut added_columns = added.columns;
    let mut change = false;
    let mut after = None;
    let mut first_position = false;
    let mut indexes: Vec<(&'static str, Option<String>)> = Vec::new();
    let mut key: Option<ForeignKey> = None;
    let table_name = table.name.clone();
    let name = added_columns.last().map(|c| c.name.clone()).unwrap_or_default();
    for link in &links[1..] {
        let modifier = link.name.to_ascii_lowercase();
        let value = link.args.first().map(|a| &a.value);
        let each = |columns: &mut Vec<Column>, f: &dyn Fn(&mut Column)| columns.iter_mut().for_each(f);
        let flag = || value.is_none_or(|v| reader.literal(v) != Some(Literal::Bool(false)));
        // A foreign key's own modifiers follow the call that made it.
        if let Some(key) = key.as_mut()
            && key_modifiers(reader, key, std::slice::from_ref(link)).is_ok()
        {
            continue;
        }
        match modifier.as_str() {
            "nullable" => {
                let nullable = flag();
                each(&mut added_columns, &|c| c.nullable = nullable);
            }
            "default" => {
                let Some(value) = value else { continue };
                let (default, expression) = default_value(reader, value);
                each(&mut added_columns, &|c| {
                    c.default = Some(default.clone());
                    if expression {
                        c.options.insert("defaultExpression".into(), json!(true));
                    }
                });
            }
            "unsigned" => each(&mut added_columns, &|c| c.unsigned = true),
            "autoincrement" => each(&mut added_columns, &|c| c.auto_increment = true),
            "usecurrent" => each(&mut added_columns, &|c| {
                c.default = Some(json!("CURRENT_TIMESTAMP"));
                c.options.insert("defaultExpression".into(), json!(true));
            }),
            "usecurrentonupdate" => each(&mut added_columns, &|c| {
                c.options.insert("onUpdate".into(), json!("CURRENT_TIMESTAMP"));
            }),
            "change" => change = true,
            "after" => after = reader.string(value),
            "first" => first_position = true,
            "primary" | "unique" | "index" | "fulltext" | "spatialindex" => {
                if !flag() {
                    continue;
                }
                let kind = match modifier.as_str() {
                    "spatialindex" => "spatial",
                    "primary" => "primary",
                    "unique" => "unique",
                    "fulltext" => "fulltext",
                    _ => "index",
                };
                let name = value.and_then(|v| match reader.literal(v) {
                    Some(Literal::String(name)) => Some(name),
                    _ => None,
                });
                indexes.push((kind, name));
            }
            "comment" | "charset" | "collation" | "virtualas" | "storedas" | "generatedas" | "from" | "startingvalue" | "srid" => {
                let option = match modifier.as_str() {
                    "virtualas" => "virtualAs",
                    "storedas" => "storedAs",
                    "generatedas" => "generatedAs",
                    "startingvalue" => "from",
                    other => other,
                };
                let shown = value.map(|v| reader.string(Some(v)).unwrap_or_else(|| reader.text(v)));
                each(&mut added_columns, &|c| {
                    c.options.insert(option.into(), json!(shown));
                });
            }
            "invisible" | "always" | "persisted" => each(&mut added_columns, &|c| {
                c.options.insert(modifier.clone(), json!(true));
            }),
            "type" => match reader.string(value) {
                Some(kind) => each(&mut added_columns, &|c| {
                    c.kind = kind.clone();
                    c.arguments.clear();
                }),
                None => reader.unresolved(state, link.expr, "the column type is computed"),
            },
            "constrained" if added.foreign_id => {
                let args = bind(link.args, &["table", "column", "indexName"]).unwrap_or_default();
                let references = reader.string(args.get(1).copied().flatten()).unwrap_or_else(|| "id".into());
                let on = match args.first().copied().flatten() {
                    Some(on) => match reader.string(Some(on)) {
                        Some(on) => on,
                        None => {
                            reader.unresolved(state, link.expr, "the referenced table is computed");
                            continue;
                        }
                    },
                    None => added.model_table.clone().unwrap_or_else(|| constrained_table(&name, &references)),
                };
                let key_name = reader
                    .string(args.get(2).copied().flatten())
                    .unwrap_or_else(|| index_name(&table_name, std::slice::from_ref(&name), "foreign"));
                key = Some(ForeignKey {
                    name: key_name,
                    columns: vec![name.clone()],
                    on: Some(on),
                    references: vec![references],
                    on_delete: None,
                    on_update: None,
                    origin: origin.clone(),
                });
            }
            "references" if added.foreign_id => {
                let mut made = ForeignKey {
                    name: index_name(&table_name, std::slice::from_ref(&name), "foreign"),
                    columns: vec![name.clone()],
                    on: None,
                    references: Vec::new(),
                    on_delete: None,
                    on_update: None,
                    origin: origin.clone(),
                };
                match key_modifiers(reader, &mut made, std::slice::from_ref(link)) {
                    Ok(()) => key = Some(made),
                    Err(reason) => reader.unresolved(state, link.expr, &reason),
                }
            }
            _ => reader.unresolved(state, link.expr, "a column modifier Projections doesn't apply"),
        }
    }
    let index_columns: Vec<String> = match &added.index {
        Some((columns, _)) => columns.clone(),
        None => vec![name.clone()],
    };
    for column in added_columns {
        if change {
            match table.column_mut(&column.name) {
                Some(existing) => {
                    *existing = column;
                }
                None => {
                    state.notes.push(format!(
                        "{}:{} changes column {} of {}, which doesn't have it",
                        origin.source, origin.line, column.name, table.name
                    ));
                    table.add_column(column, after.as_deref(), first_position);
                }
            }
        } else {
            let placed = after.clone();
            table.add_column(column.clone(), placed.as_deref(), first_position);
            // Columns added together stay in order after the first.
            if after.is_some() {
                after = Some(column.name);
            }
        }
    }
    if let Some((columns, name)) = added.index {
        let name = name.unwrap_or_else(|| index_name(&table.name, &columns, "index"));
        table.add_index(Index {
            kind: "index",
            name,
            columns,
            options: serde_json::Map::new(),
            origin: origin.clone(),
        });
    }
    for (kind, name) in indexes {
        let suffix = if kind == "spatial" { "spatialindex" } else { kind };
        let name = name.unwrap_or_else(|| index_name(&table.name, &index_columns, suffix));
        table.add_index(Index {
            kind,
            name,
            columns: index_columns.clone(),
            options: serde_json::Map::new(),
            origin: origin.clone(),
        });
    }
    if let Some(key) = key {
        table.add_foreign_key(key);
    }
}
