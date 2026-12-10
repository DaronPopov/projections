//! Conditions on what the schema has, and which `Schema` facade calls a chain is.

use super::*;

impl Reader<'_> {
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
    pub(super) fn schema_call<'c>(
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
}
