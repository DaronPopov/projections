//! A Blueprint callback (`function (Blueprint $table) { ... }`) applied to its table: the columns it adds or
//! changes with their modifiers, the indexes and foreign keys it adds, and what it drops and renames.

use crate::columns::{self, Value as Arg};
use crate::migration::Reader;
use crate::state::{Column, ForeignKey, Index, Origin, State, Table, index_name};
use projections_extractor_php_support::laravel::plural;
use projections_extractor_php_support::{Expr, ExprKind, Function, Link, Literal, Root, Stmt, StmtKind, bind, chain};
use serde_json::{Value, json};

mod commands;
mod definitions;
use commands::*;
use definitions::*;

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
            if let Err(reason) = index_command(reader, table, &method, &calls.links, origin) {
                fail(reader, state, &reason)
            }
        }
        "foreign" => {
            if let Err(reason) = foreign_command(reader, table, &calls.links, origin) {
                fail(reader, state, &reason)
            }
        }
        "dropprimary" | "dropunique" | "dropindex" | "dropfulltext" | "dropspatialindex" | "dropforeign" => {
            if let Err(reason) = drop_index_command(reader, state, table, &method, &calls.links, origin) {
                fail(reader, state, &reason)
            }
        }
        "dropconstrainedforeignid" | "dropforeignidfor" | "dropconstrainedforeignidfor" => {
            if let Err(reason) = drop_foreign_id_command(reader, state, table, &method, &calls.links, origin) {
                fail(reader, state, &reason)
            }
        }
        "dropcolumn" => {
            if let Err(reason) = drop_column_command(reader, state, table, &calls.links, origin) {
                fail(reader, state, &reason)
            }
        }
        "renamecolumn" | "renameindex" => {
            if let Err(reason) = rename_command(reader, state, table, &method, &calls.links, origin) {
                fail(reader, state, &reason)
            }
        }
        "dropmorphs" => {
            if let Err(reason) = drop_morphs_command(reader, state, table, &calls.links, origin) {
                fail(reader, state, &reason)
            }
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
