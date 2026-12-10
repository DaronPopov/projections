//! The schema a `php artisan schema:dump` file (`database/schema/<connection>-schema.sql`) declares, and the
//! migrations it already holds.
//!
//! Laravel writes the dump with the database's own tool (mysqldump, pg_dump or sqlite3's `.schema`), then appends the
//! rows of its `migrations` table: a new database loads the dump and runs only the migrations not listed there. This
//! reads the dump's `CREATE TABLE`, `CREATE INDEX` and `ALTER TABLE ... ADD` statements into the tables the
//! migrations would have built, with SQL types mapped back to Blueprint types, and the migration rows from their
//! `INSERT` statements or pg_dump's `COPY` block. Session settings, sequences and the like are the dump tool's
//! boilerplate; any other statement is listed as unresolved.

use crate::state::{Column, ForeignKey, Index, Origin, State, Table, Unresolved, index_name};
use serde_json::{Map, Value, json};
use std::collections::BTreeSet;

/// Laravel's own table of the migrations run, which the dump holds but no migration creates.
const MIGRATIONS_TABLE: &str = "migrations";
/// MySQL's `tinyint(1)`, which Laravel's `boolean` creates.
const BOOLEAN_TINYINT: &str = "1";

#[derive(Clone, Debug, PartialEq)]
enum Kind {
    Word,
    /// A quoted name: `` `users` `` or `"users"`.
    Quoted,
    String,
    Number,
    Punct,
}

#[derive(Clone, Debug)]
struct Token {
    kind: Kind,
    text: String,
    line: usize,
}

impl Token {
    fn is(&self, word: &str) -> bool {
        self.kind == Kind::Word && self.text.eq_ignore_ascii_case(word)
    }

    fn punct(&self, punct: &str) -> bool {
        self.kind == Kind::Punct && self.text == punct
    }

    /// A name, quoted or not.
    fn name(&self) -> Option<&str> {
        matches!(self.kind, Kind::Word | Kind::Quoted).then_some(self.text.as_str())
    }
}

/// SQL tokens, without comments and whitespace.
fn tokenize(source: &str) -> Vec<Token> {
    let chars: Vec<char> = source.chars().collect();
    let mut tokens = Vec::new();
    let (mut at, mut line) = (0, 1);
    while at < chars.len() {
        let c = chars[at];
        let start_line = line;
        if c == '\n' {
            line += 1;
            at += 1;
        } else if c.is_whitespace() {
            at += 1;
        } else if c == '-' && chars.get(at + 1) == Some(&'-') || c == '#' {
            while at < chars.len() && chars[at] != '\n' {
                at += 1;
            }
        } else if c == '/' && chars.get(at + 1) == Some(&'*') {
            at += 2;
            while at < chars.len() && !(chars[at] == '*' && chars.get(at + 1) == Some(&'/')) {
                if chars[at] == '\n' {
                    line += 1;
                }
                at += 1;
            }
            at += 2;
        } else if matches!(c, '\'' | '`' | '"') {
            let mut text = String::new();
            at += 1;
            while at < chars.len() {
                let d = chars[at];
                if d == '\\' && c == '\'' {
                    if let Some(next) = chars.get(at + 1) {
                        text.push(*next);
                    }
                    at += 2;
                    continue;
                }
                if d == c {
                    if chars.get(at + 1) == Some(&c) {
                        text.push(c);
                        at += 2;
                        continue;
                    }
                    at += 1;
                    break;
                }
                if d == '\n' {
                    line += 1;
                }
                text.push(d);
                at += 1;
            }
            let kind = if c == '\'' { Kind::String } else { Kind::Quoted };
            tokens.push(Token {
                kind,
                text,
                line: start_line,
            });
        } else if c.is_ascii_digit() || (c == '-' && chars.get(at + 1).is_some_and(char::is_ascii_digit)) {
            let start = at;
            at += 1;
            while at < chars.len() && (chars[at].is_ascii_digit() || chars[at] == '.') {
                at += 1;
            }
            tokens.push(Token {
                kind: Kind::Number,
                text: chars[start..at].iter().collect(),
                line,
            });
        } else if c.is_alphanumeric() || c == '_' || c == '$' {
            let start = at;
            while at < chars.len() && (chars[at].is_alphanumeric() || matches!(chars[at], '_' | '$')) {
                at += 1;
            }
            tokens.push(Token {
                kind: Kind::Word,
                text: chars[start..at].iter().collect(),
                line,
            });
        } else {
            let text = if c == ':' && chars.get(at + 1) == Some(&':') {
                at += 2;
                "::".to_owned()
            } else {
                at += 1;
                c.to_string()
            };
            tokens.push(Token {
                kind: Kind::Punct,
                text,
                line,
            });
        }
    }
    tokens
}

/// What a dump holds: its tables and the migrations it includes.
pub struct Dump {
    pub migrations: BTreeSet<String>,
}

/// pg_dump's `COPY ... migrations ... FROM stdin;` blocks, removed from `source`, and the migration names in them.
fn copy_blocks(source: &str, migrations: &mut BTreeSet<String>) -> String {
    let mut kept = String::new();
    let mut copying = false;
    for line in source.split_inclusive('\n') {
        let trimmed = line.trim();
        if copying {
            if trimmed == "\\." {
                copying = false;
            } else if let Some(name) = trimmed.split('\t').nth(1) {
                migrations.insert(name.to_owned());
            }
            // Keep line numbers.
            kept.push('\n');
            continue;
        }
        let upper = trimmed.to_ascii_uppercase();
        if upper.starts_with("COPY ") && upper.ends_with("FROM STDIN;") {
            copying = true;
            kept.push('\n');
            continue;
        }
        kept.push_str(line);
    }
    kept
}

/// Splits tokens into statements at top-level semicolons.
fn statements(tokens: Vec<Token>) -> Vec<Vec<Token>> {
    let mut statements = Vec::new();
    let mut current = Vec::new();
    for token in tokens {
        if token.punct(";") {
            if !current.is_empty() {
                statements.push(std::mem::take(&mut current));
            }
        } else {
            current.push(token);
        }
    }
    if !current.is_empty() {
        statements.push(current);
    }
    statements
}

/// The dump tool's own statements: session settings, sequences, locks and the `DROP` before each `CREATE`.
fn boilerplate(tokens: &[Token]) -> bool {
    let word = |at: usize| tokens.get(at).filter(|t| t.kind == Kind::Word).map(|t| t.text.to_ascii_uppercase());
    let (first, second) = (word(0), word(1));
    matches!(
        first.as_deref(),
        Some("SET" | "SELECT" | "LOCK" | "UNLOCK" | "USE" | "BEGIN" | "COMMIT" | "PRAGMA" | "START" | "DELIMITER")
    ) || matches!(
        (first.as_deref(), second.as_deref()),
        (Some("CREATE" | "ALTER"), Some("SEQUENCE" | "SCHEMA" | "EXTENSION"))
            | (Some("DROP"), Some("TABLE" | "VIEW" | "SEQUENCE" | "INDEX"))
            | (Some("COMMENT"), Some("ON"))
    )
}

/// The last part of a qualified name: `users` for `public.users`.
fn object(tokens: &[Token], at: &mut usize) -> Option<String> {
    let mut name = tokens.get(*at)?.name()?.to_owned();
    *at += 1;
    while tokens.get(*at).is_some_and(|t| t.punct(".")) {
        name = tokens.get(*at + 1)?.name()?.to_owned();
        *at += 2;
    }
    Some(name)
}

/// The tokens inside the parentheses that open at `at`, split at top-level commas; `at` moves past them.
fn group(tokens: &[Token], at: &mut usize) -> Option<Vec<Vec<Token>>> {
    if !tokens.get(*at)?.punct("(") {
        return None;
    }
    let mut depth = 0;
    let mut items = vec![Vec::new()];
    while let Some(token) = tokens.get(*at) {
        *at += 1;
        if token.punct("(") {
            depth += 1;
            if depth == 1 {
                continue;
            }
        } else if token.punct(")") {
            depth -= 1;
            if depth == 0 {
                return Some(items.into_iter().filter(|i| !i.is_empty()).collect());
            }
        } else if token.punct(",") && depth == 1 {
            items.push(Vec::new());
            continue;
        }
        items.last_mut()?.push(token.clone());
    }
    None
}

/// The names of a column list: `(id)`, `` (`team_id`, `user_id`) ``, ignoring lengths and orders.
fn names(tokens: &[Token], at: &mut usize) -> Option<Vec<String>> {
    Some(
        group(tokens, at)?
            .iter()
            .filter_map(|item| item.first()?.name().map(str::to_owned))
            .collect(),
    )
}

/// A SQL type's Blueprint type and arguments.
fn blueprint_type(words: &[String], arguments: &[String], unsigned: bool) -> (String, Vec<String>, bool) {
    let joined = words.join(" ").to_ascii_lowercase();
    let first = words.first().map(|w| w.to_ascii_lowercase()).unwrap_or_default();
    let args = arguments.to_vec();
    let tz = joined.contains("with time zone");
    let precision = |args: Vec<String>| args.into_iter().filter(|a| a != "0").collect::<Vec<_>>();
    let (kind, args) = match first.as_str() {
        "bigint" | "int8" | "bigserial" => ("bigInteger", vec![]),
        "int" | "integer" | "int4" | "serial" => ("integer", vec![]),
        "mediumint" => ("mediumInteger", vec![]),
        "smallint" | "int2" | "smallserial" => ("smallInteger", vec![]),
        "tinyint" if args == [BOOLEAN_TINYINT] && !unsigned => ("boolean", vec![]),
        "tinyint" => ("tinyInteger", vec![]),
        "boolean" | "bool" => ("boolean", vec![]),
        // SQLite's `varchar` has no length; Laravel's `string` has its default one.
        "varchar" | "nvarchar" if args.is_empty() => ("string", vec![crate::columns::STRING_LENGTH.to_string()]),
        "varchar" | "nvarchar" => ("string", args),
        "character" if joined.starts_with("character varying") => ("string", args),
        "char" | "character" | "bpchar" => ("char", args),
        "text" | "tinytext" | "mediumtext" | "longtext" => (
            match first.as_str() {
                "tinytext" => "tinyText",
                "mediumtext" => "mediumText",
                "longtext" => "longText",
                _ => "text",
            },
            vec![],
        ),
        "timestamp" | "timestamptz" => (
            if tz || first == "timestamptz" { "timestampTz" } else { "timestamp" },
            precision(args),
        ),
        "datetime" => ("dateTime", precision(args)),
        "time" | "timetz" => (if tz || first == "timetz" { "timeTz" } else { "time" }, precision(args)),
        "date" => ("date", vec![]),
        "year" => ("year", vec![]),
        "decimal" | "numeric" => ("decimal", args),
        "double" | "float8" => ("double", vec![]),
        "float" | "real" | "float4" => ("float", args),
        "json" => ("json", vec![]),
        "jsonb" => ("jsonb", vec![]),
        "uuid" => ("uuid", vec![]),
        "inet" => ("ipAddress", vec![]),
        "macaddr" => ("macAddress", vec![]),
        "enum" | "set" => (first.as_str(), args),
        "binary" | "varbinary" | "blob" | "bytea" | "longblob" | "mediumblob" | "tinyblob" => ("binary", vec![]),
        "geometry" | "geography" | "point" | "polygon" | "linestring" => ("geometry", vec![]),
        _ => return (joined, args, false),
    };
    let integer = kind.ends_with("Integer") || kind == "integer";
    let serial = first.ends_with("serial");
    (kind.to_owned(), args, integer && serial)
}

/// A default's value: a number or boolean the column's type reads it as, a string, `null`, or an expression.
fn default(tokens: &[Token], kind: &str) -> (Value, bool) {
    let Some(first) = tokens.first() else {
        return (Value::Null, false);
    };
    let numeric = kind.to_ascii_lowercase().contains("int") || matches!(kind, "decimal" | "double" | "float");
    match (&first.kind, tokens.len()) {
        (Kind::Word, 1) if first.is("NULL") => (Value::Null, false),
        (Kind::Word, 1) if first.is("true") || first.is("false") => (json!(first.is("true")), false),
        (Kind::String | Kind::Number, _) if kind == "boolean" && matches!(first.text.as_str(), "0" | "1") => {
            (json!(first.text == "1"), false)
        }
        (Kind::String | Kind::Number, _) if numeric => match first.text.parse::<i64>() {
            Ok(number) => (json!(number), false),
            Err(_) => (first.text.parse::<f64>().map_or_else(|_| json!(first.text), Value::from), false),
        },
        // pg_dump casts a string default: `'draft'::character varying`.
        (Kind::String, _) if tokens.len() == 1 || tokens[1].punct("::") => (json!(first.text), false),
        (Kind::Number, 1) => (json!(first.text), false),
        _ => {
            let text: Vec<&str> = tokens.iter().map(|t| t.text.as_str()).collect();
            (
                json!(text.join(" ").replace(" ( ", "(").replace(" )", ")").replace("( ", "(")),
                true,
            )
        }
    }
}

/// Words that end a column's type and start its constraints.
const COLUMN_KEYWORDS: [&str; 17] = [
    "NOT",
    "NULL",
    "DEFAULT",
    "PRIMARY",
    "UNIQUE",
    "AUTO_INCREMENT",
    "AUTOINCREMENT",
    "COMMENT",
    "CHARACTER",
    "CHARSET",
    "COLLATE",
    "GENERATED",
    "REFERENCES",
    "CHECK",
    "CONSTRAINT",
    "ON",
    "AS",
];

fn column(item: &[Token], origin: &Origin) -> Option<(Column, bool, bool)> {
    let name = item.first()?.name()?.to_owned();
    let mut at = 1;
    let (mut words, mut arguments, mut unsigned) = (Vec::new(), Vec::new(), false);
    while let Some(token) = item.get(at) {
        // PostgreSQL's `character varying` is a type; `CHARACTER SET` a column's character set.
        let character_type = token.is("CHARACTER") && !item.get(at + 1).is_some_and(|t| t.is("SET"));
        if token.kind == Kind::Word && COLUMN_KEYWORDS.iter().any(|k| token.is(k)) && !character_type {
            break;
        }
        if token.punct("(") {
            arguments = group(item, &mut at)?
                .iter()
                .map(|arg| {
                    let quoted = arg.len() == 1 && arg[0].kind == Kind::String;
                    let text: Vec<&str> = arg.iter().map(|t| t.text.as_str()).collect();
                    if quoted {
                        format!("'{}'", arg[0].text.replace('\'', "''"))
                    } else {
                        text.join(" ")
                    }
                })
                .collect();
            continue;
        }
        if token.is("unsigned") {
            unsigned = true;
        } else if token.is("zerofill") || token.punct("[") || token.punct("]") {
        } else {
            words.push(token.text.clone());
        }
        at += 1;
    }
    let (kind, arguments, serial) = blueprint_type(&words, &arguments, unsigned);
    let mut column = Column {
        name,
        kind,
        arguments,
        unsigned,
        auto_increment: serial,
        nullable: true,
        default: None,
        options: Map::new(),
        origin: origin.clone(),
    };
    let (mut primary, mut unique) = (false, false);
    while let Some(token) = item.get(at) {
        at += 1;
        if token.is("NOT") && item.get(at).is_some_and(|t| t.is("NULL")) {
            column.nullable = false;
            at += 1;
        } else if token.is("NULL") {
            column.nullable = true;
        } else if token.is("DEFAULT") {
            let start = at;
            let mut depth = 0;
            while let Some(t) = item.get(at) {
                if depth == 0 && t.kind == Kind::Word && COLUMN_KEYWORDS.iter().any(|k| t.is(k)) && at > start {
                    break;
                }
                if t.punct("(") {
                    depth += 1;
                } else if t.punct(")") {
                    depth -= 1;
                }
                at += 1;
            }
            let (value, expression) = default(&item[start..at], &column.kind);
            if expression && value.as_str().is_some_and(|v| v.starts_with("nextval")) {
                column.auto_increment = true;
                continue;
            }
            // `DEFAULT NULL` is what a nullable column without a default dumps as.
            if value.is_null() {
                continue;
            }
            column.default = Some(value);
            if expression {
                column.options.insert("defaultExpression".into(), json!(true));
            }
        } else if token.is("PRIMARY") {
            primary = true;
            at += 1;
        } else if token.is("UNIQUE") {
            unique = true;
        } else if token.is("AUTO_INCREMENT") || token.is("AUTOINCREMENT") {
            column.auto_increment = true;
        } else if token.is("COMMENT") {
            if let Some(comment) = item.get(at) {
                column.options.insert("comment".into(), json!(comment.text));
                at += 1;
            }
        } else if token.is("ON") && item.get(at).is_some_and(|t| t.is("UPDATE")) {
            if let Some(value) = item.get(at + 1) {
                column.options.insert("onUpdate".into(), json!(value.text));
                at += 2;
            }
        } else if token.is("CHARACTER") || token.is("CHARSET") || token.is("COLLATE") {
            // The table's or database's character set; Laravel only writes one the migration names.
            at += if token.is("CHARACTER") { 2 } else { 1 };
        }
    }
    Some((column, primary, unique))
}

/// Reads a `FOREIGN KEY (...) REFERENCES t (...) ON DELETE ...` clause from `at`.
fn foreign_key(item: &[Token], at: &mut usize, name: Option<String>, table: &str, origin: &Origin) -> Option<ForeignKey> {
    while item.get(*at).is_some_and(|t| t.is("FOREIGN") || t.is("KEY")) {
        *at += 1;
    }
    // MySQL's `FOREIGN KEY name (...)`.
    if item.get(*at).is_some_and(|t| !t.punct("(")) {
        *at += 1;
    }
    let columns = names(item, at)?;
    if !item.get(*at)?.is("REFERENCES") {
        return None;
    }
    *at += 1;
    let on = object(item, at)?;
    let references = if item.get(*at).is_some_and(|t| t.punct("(")) {
        names(item, at)?
    } else {
        vec!["id".into()]
    };
    let mut key = ForeignKey {
        name: name.unwrap_or_else(|| index_name(table, &columns, "foreign")),
        columns,
        on: Some(on),
        references,
        on_delete: None,
        on_update: None,
        origin: origin.clone(),
    };
    while let Some(token) = item.get(*at) {
        *at += 1;
        if token.is("ON") {
            let event = item.get(*at)?.text.to_ascii_lowercase();
            *at += 1;
            let mut action = item.get(*at)?.text.to_ascii_lowercase();
            *at += 1;
            if matches!(action.as_str(), "set" | "no") {
                action = format!("{action} {}", item.get(*at)?.text.to_ascii_lowercase());
                *at += 1;
            }
            match event.as_str() {
                "delete" => key.on_delete = Some(action),
                "update" => key.on_update = Some(action),
                _ => {}
            }
        }
    }
    Some(key)
}

/// A table constraint or MySQL index item of `CREATE TABLE`, or `ALTER TABLE ... ADD`'s: whether it was one.
fn constraint(table: &mut Table, item: &[Token], origin: &Origin) -> bool {
    let mut at = 0;
    let mut name = None;
    if item.first().is_some_and(|t| t.is("CONSTRAINT")) {
        name = item.get(1).and_then(Token::name).map(str::to_owned);
        at = 2;
    }
    let Some(first) = item.get(at) else { return false };
    let kind = if first.is("PRIMARY") {
        "primary"
    } else if first.is("UNIQUE") {
        "unique"
    } else if first.is("KEY") || first.is("INDEX") {
        "index"
    } else if first.is("FULLTEXT") {
        "fulltext"
    } else if first.is("SPATIAL") {
        "spatial"
    } else if first.is("FOREIGN") {
        return match foreign_key(item, &mut at, name, &table.name, origin) {
            Some(key) => {
                table.add_foreign_key(key);
                true
            }
            None => false,
        };
    } else {
        return false;
    };
    at += 1;
    while item.get(at).is_some_and(|t| t.is("KEY") || t.is("INDEX")) {
        at += 1;
    }
    if item.get(at).is_some_and(|t| !t.punct("(")) {
        name = item.get(at).and_then(Token::name).map(str::to_owned);
        at += 1;
    }
    let Some(columns) = names(item, &mut at) else { return false };
    let name = name.unwrap_or_else(|| index_name(&table.name, &columns, kind));
    table.add_index(Index {
        kind,
        name,
        columns,
        options: Map::new(),
        origin: origin.clone(),
    });
    true
}

struct Reader<'a> {
    path: &'a str,
    state: State,
    migrations: BTreeSet<String>,
}

impl Reader<'_> {
    fn origin(&self, line: usize) -> Origin {
        Origin {
            source: self.path.to_owned(),
            line,
        }
    }

    fn unresolved(&mut self, tokens: &[Token], reason: &str) {
        let text: Vec<&str> = tokens.iter().take(12).map(|t| t.text.as_str()).collect();
        let line = tokens.first().map_or(1, |t| t.line);
        self.state.unresolved.push(Unresolved {
            text: text.join(" "),
            reason: reason.to_owned(),
            origin: self.origin(line),
        });
    }

    fn statement(&mut self, tokens: &[Token]) {
        if boilerplate(tokens) {
            return;
        }
        let read = match tokens.first().map(|t| t.text.to_ascii_uppercase()).as_deref() {
            Some("CREATE") => self.create(tokens),
            Some("ALTER") => self.alter(tokens),
            Some("INSERT") => self.insert(tokens),
            _ => false,
        };
        if !read {
            self.unresolved(tokens, "a statement of the schema dump Projections doesn't read");
        }
    }

    fn create(&mut self, tokens: &[Token]) -> bool {
        let mut at = 1;
        let unique = tokens.get(at).is_some_and(|t| t.is("UNIQUE"));
        if unique {
            at += 1;
        }
        if tokens.get(at).is_some_and(|t| t.is("INDEX")) {
            return self.create_index(tokens, at + 1, unique);
        }
        if !tokens.get(at).is_some_and(|t| t.is("TABLE")) {
            return false;
        }
        at += 1;
        if tokens.get(at).is_some_and(|t| t.is("IF")) {
            at += 3;
        }
        let Some(name) = object(tokens, &mut at) else { return false };
        let origin = self.origin(tokens[0].line);
        let Some(items) = group(tokens, &mut at) else { return false };
        if name.eq_ignore_ascii_case(MIGRATIONS_TABLE) {
            return true;
        }
        let mut table = Table::new(&name, "", origin);
        let mut keyed = Vec::new();
        for item in items {
            let origin = self.origin(item[0].line);
            if constraint(&mut table, &item, &origin) {
                continue;
            }
            match column(&item, &origin) {
                Some((column, primary, unique)) => {
                    if primary {
                        keyed.push(column.name.clone());
                    }
                    if unique {
                        let columns = vec![column.name.clone()];
                        table.add_index(Index {
                            kind: "unique",
                            name: index_name(&name, &columns, "unique"),
                            columns,
                            options: Map::new(),
                            origin: origin.clone(),
                        });
                    }
                    table.columns.push(column);
                }
                None => self.unresolved(&item, "a column definition Projections doesn't read"),
            }
        }
        if !keyed.is_empty() {
            table.add_index(Index {
                kind: "primary",
                name: index_name(&name, &keyed, "primary"),
                columns: keyed,
                options: Map::new(),
                origin: table.origin.clone(),
            });
        }
        // MySQL indexes each foreign key under its name; Laravel adds no index of its own.
        let keys: Vec<String> = table.foreign_keys.iter().map(|k| k.name.to_lowercase()).collect();
        table
            .indexes
            .retain(|i| i.kind != "index" || !keys.contains(&i.name.to_lowercase()));
        // Laravel's auto-incrementing columns are its integer key's; a key over one says so.
        for options in tail_options(tokens, at) {
            table.options.insert(options.0, json!(options.1));
        }
        self.state.tables.push(table);
        true
    }

    fn create_index(&mut self, tokens: &[Token], mut at: usize, unique: bool) -> bool {
        if tokens.get(at).is_some_and(|t| t.is("IF")) {
            at += 3;
        }
        let Some(name) = object(tokens, &mut at) else { return false };
        if !tokens.get(at).is_some_and(|t| t.is("ON")) {
            return false;
        }
        at += 1;
        while tokens.get(at).is_some_and(|t| t.is("ONLY")) {
            at += 1;
        }
        let Some(table_name) = object(tokens, &mut at) else { return false };
        let mut algorithm = None;
        if tokens.get(at).is_some_and(|t| t.is("USING")) {
            algorithm = tokens.get(at + 1).map(|t| t.text.to_ascii_lowercase());
            at += 2;
        }
        let Some(columns) = names(tokens, &mut at) else { return false };
        let origin = self.origin(tokens[0].line);
        let Some(index) = self.state.find("", &table_name) else {
            return false;
        };
        let mut options = Map::new();
        if let Some(algorithm) = algorithm.filter(|a| a != "btree") {
            options.insert("algorithm".into(), json!(algorithm));
        }
        self.state.tables[index].add_index(Index {
            kind: if unique { "unique" } else { "index" },
            name,
            columns,
            options,
            origin,
        });
        true
    }

    fn alter(&mut self, tokens: &[Token]) -> bool {
        let mut at = 1;
        if !tokens.get(at).is_some_and(|t| t.is("TABLE")) {
            return false;
        }
        at += 1;
        while tokens.get(at).is_some_and(|t| t.is("ONLY") || t.is("IF") || t.is("EXISTS")) {
            at += 1;
        }
        let Some(name) = object(tokens, &mut at) else { return false };
        let origin = self.origin(tokens[0].line);
        let Some(index) = self.state.find("", &name) else {
            return name.eq_ignore_ascii_case(MIGRATIONS_TABLE);
        };
        let rest = &tokens[at..];
        // pg_dump: `ALTER TABLE ONLY users ALTER COLUMN id SET DEFAULT nextval(...)` makes it auto-increment.
        if rest.first().is_some_and(|t| t.is("ALTER")) {
            let column = rest
                .iter()
                .position(|t| t.is("COLUMN"))
                .and_then(|i| rest.get(i + 1))
                .and_then(Token::name);
            let serial = rest.iter().any(|t| t.is("nextval"));
            if let (Some(column), true) = (column, serial) {
                if let Some(column) = self.state.tables[index].column_mut(column) {
                    column.auto_increment = true;
                }
                return true;
            }
            return rest.iter().any(|t| t.is("OWNER"));
        }
        if rest.first().is_some_and(|t| t.is("OWNER")) {
            return true;
        }
        if !rest.first().is_some_and(|t| t.is("ADD")) {
            return false;
        }
        constraint(&mut self.state.tables[index], &rest[1..], &origin)
    }

    /// `INSERT INTO migrations ...`: the names of the migrations the dump holds.
    fn insert(&mut self, tokens: &[Token]) -> bool {
        let mut at = 2;
        let into = object(tokens, &mut at);
        if !into.is_some_and(|name| name.eq_ignore_ascii_case(MIGRATIONS_TABLE)) {
            return false;
        }
        for token in &tokens[at..] {
            if token.kind == Kind::String {
                self.migrations.insert(token.text.clone());
            }
        }
        true
    }
}

/// A MySQL table's options after its definition (`ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='...'`): only its
/// comment, which a migration writes; the engine and character set are the server's defaults.
fn tail_options(tokens: &[Token], at: usize) -> Vec<(String, String)> {
    let rest = &tokens[at.min(tokens.len())..];
    rest.iter()
        .position(|t| t.is("COMMENT"))
        .and_then(|i| rest.get(i + 2).or(rest.get(i + 1)).filter(|t| t.kind == Kind::String))
        .map(|comment| vec![("comment".to_owned(), comment.text.clone())])
        .unwrap_or_default()
}

/// Reads a schema dump into a state of its tables, and the migrations it holds.
pub fn read(source: &str, path: &str) -> (State, Dump) {
    let mut migrations = BTreeSet::new();
    let source = copy_blocks(source, &mut migrations);
    let mut reader = Reader {
        path,
        state: State::default(),
        migrations,
    };
    for statement in statements(tokenize(&source)) {
        reader.statement(&statement);
    }
    let migrations = reader.migrations;
    (reader.state, Dump { migrations })
}

#[cfg(test)]
mod tests {
    use super::read;
    use crate::columns::shown_type;

    #[test]
    fn reads_mysql_and_postgres_dumps() {
        let mysql = "/*!40101 SET NAMES utf8 */;\nDROP TABLE IF EXISTS `users`;\nCREATE TABLE `users` (\n  `id` bigint unsigned NOT NULL AUTO_INCREMENT,\n  `name` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,\n  `active` tinyint(1) NOT NULL DEFAULT '1',\n  `created_at` timestamp NULL DEFAULT NULL,\n  PRIMARY KEY (`id`),\n  UNIQUE KEY `users_name_unique` (`name`)\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;\nCREATE TABLE `posts` (\n  `id` bigint unsigned NOT NULL AUTO_INCREMENT,\n  `user_id` bigint unsigned NOT NULL,\n  PRIMARY KEY (`id`),\n  KEY `posts_user_id_foreign` (`user_id`),\n  CONSTRAINT `posts_user_id_foreign` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE\n);\nINSERT INTO `migrations` VALUES (1,'0001_01_01_000000_create_users_table',1);\nCREATE TRIGGER t BEFORE INSERT ON users FOR EACH ROW SET NEW.name = 'x';\n";
        let (state, dump) = read(mysql, "database/schema/mysql-schema.sql");
        assert_eq!(dump.migrations.iter().collect::<Vec<_>>(), ["0001_01_01_000000_create_users_table"]);
        let users = &state.tables[0];
        let types: Vec<String> = users.columns.iter().map(shown_type).collect();
        assert_eq!(types, ["unsignedBigInteger", "string(255)", "boolean", "timestamp"]);
        assert_eq!(users.columns[2].default, Some(serde_json::json!(true)));
        assert!(users.columns[3].nullable && !users.columns[1].nullable);
        assert_eq!(users.primary_key(), ["id"]);
        let posts = &state.tables[1];
        assert_eq!(posts.indexes.len(), 1, "the foreign key's own index is MySQL's");
        assert_eq!(posts.foreign_keys[0].on_delete.as_deref(), Some("cascade"));
        assert_eq!(state.unresolved.len(), 1);

        let pg = "SET statement_timeout = 0;\nCREATE TABLE public.users (\n    id bigint NOT NULL,\n    status character varying(255) DEFAULT 'draft'::character varying NOT NULL,\n    amount numeric(8,2)\n);\nCREATE SEQUENCE public.users_id_seq START WITH 1;\nALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);\nALTER TABLE ONLY public.users\n    ADD CONSTRAINT users_pkey PRIMARY KEY (id);\nCREATE INDEX users_status_index ON public.users USING btree (status);\nCOPY public.migrations (id, migration, batch) FROM stdin;\n1\t0001_01_01_000000_create_users_table\t1\n\\.\n";
        let (state, dump) = read(pg, "database/schema/pgsql-schema.sql");
        assert_eq!(dump.migrations.len(), 1);
        let users = &state.tables[0];
        let types: Vec<String> = users.columns.iter().map(shown_type).collect();
        assert_eq!(types, ["bigInteger", "string(255)", "decimal(8, 2)"]);
        assert!(users.columns[0].auto_increment);
        assert_eq!(users.columns[1].default, Some(serde_json::json!("draft")));
        assert_eq!(users.indexes.len(), 2);
        assert!(state.unresolved.is_empty(), "{:?}", state.unresolved);
    }
}
