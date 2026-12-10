//! Laravel schema: the tables a Laravel application's migrations build, read without PHP, Composer, the application
//! or a database.
//!
//! Each file in `database/migrations` is a class whose `up()` calls the schema builder: `Schema::create` and
//! `Schema::table` with a Blueprint callback that adds columns (`$table->string('email')->unique()`), indexes and
//! foreign keys, and `Schema::drop`, `dropIfExists` and `rename`. Laravel runs them in file-name order; Projections
//! applies them in that order to the tables a new database would have. When the application has squashed its
//! migrations with `php artisan schema:dump`, the dump is the starting point and only the migrations it doesn't list
//! are applied, as `php artisan migrate` does. A statement it can't follow statically is listed as unresolved, never
//! guessed.

mod blueprint;
mod build;
mod columns;
mod dump;
mod migration;
mod state;

pub use build::table_id;
pub use columns::shown_type;
pub use state::{Column, ForeignKey, Index, Origin, State, Table, Unresolved};

use anyhow::{Result, ensure};
use projections_extractor_php_support::{ExprKind, StmtKind, laravel, parse};
use projections_extractor_sdk::{Context, Descriptor, Trust, database_extraction, strings, text};
use serde_json::{Value, json};

pub const ID: &str = "laravel-schema";

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: "Laravel schema",
        description: "The tables a Laravel application's migrations build: columns, keys, indexes and foreign keys",
        schema: "database/v0",
        renderer: "database",
        trust: Trust::None,
        access: projections_extractor_sdk::Access::Files,
        determinism: projections_extractor_sdk::Determinism::Pure,
        inputs: json!({
            "application": "The Laravel application's directory; otherwise every application whose composer.json requires laravel/framework",
            "paths": "More migration directories, as a service provider's loadMigrationsFrom adds them",
            "dump": "The schema dump to start from; default the application's database/schema/<connection>-schema.sql",
        }),
        template_inputs: None,
        template_execution: None,
        detects: &[
            "database/migrations/*.php",
            "**/database/migrations/*.php",
            "database/schema/*-schema.sql",
            "**/database/schema/*-schema.sql",
        ],
    }
}

pub fn requires_trust(_inputs: &Value) -> bool {
    false
}

/// The files whose changes may change what it shows, given `inputs`: its default relevance hints, globs relative to the
/// project ([`projections_extractor_sdk::relevance`]). Soft: they never limit what it reads.
pub fn relevance(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::*;

    const FILES: [&str; 3] = ["database/migrations/*.php", "database/schema/*-schema.sql", "config/database.php"];
    let mut hints = match path(inputs, "application") {
        Some(application) => under(&application, &FILES),
        None => under(
            ".",
            &FILES
                .map(|file| format!("**/{file}"))
                .iter()
                .map(String::as_str)
                .collect::<Vec<_>>(),
        ),
    };
    hints.extend(globs(inputs, &["paths"]).iter().map(|path| format!("{path}/*.php")));
    hints.extend(named(inputs, &["dump"]));
    hints
}

const LIMITATIONS: [&str; 6] = [
    "The schema a new database has after the migrations in database/migrations (and inputs.paths), applied in file-name order without PHP or a database; migrations a package or a service provider's loadMigrationsFrom adds are read only when inputs.paths names their directory.",
    "Types are Laravel's Blueprint types with the arguments Laravel gives them (string(255), decimal(8, 2)), not a database's SQL types; Schema::defaultStringLength set in a service provider isn't read, and a schema dump's SQL types are mapped back to Blueprint types.",
    "Conditions on what the schema has (Schema::hasTable, hasColumn, hasColumns, hasIndex) are evaluated; any other condition, a loop, raw SQL (DB::statement), a computed name and a method Projections doesn't know are listed in metadata.unresolved, and statements that change rows rather than the schema in metadata.skipped.",
    "foreignId()->constrained() references the table its column names, pluralized with English rules; foreignIdFor() a model's default table and key, not a $table or $primaryKey the model overrides.",
    "A table no migration read creates (a package's) is shown with only the changes the migrations read make to it, marked external.",
    "Migrations run against another connection (Schema::connection, $connection) are shown with that connection in their tables' IDs.",
];

/// One application to read: its directory (`""` or ending in `/`), its schema dump, and its migrations, each as a
/// path and its contents.
pub struct Application {
    pub root: String,
    pub dump: Option<(String, String)>,
    pub migrations: Vec<(String, String)>,
}

/// A migration's name: its file's name without `.php`, as the `migrations` table records it.
fn migration_name(path: &str) -> &str {
    let file = path.rsplit('/').next().unwrap_or(path);
    file.strip_suffix(".php").unwrap_or(file)
}

/// Whether `path` is a migration Laravel runs from `directory` (`database/migrations/`, ending in `/`): a `*_*.php`
/// directly in it.
fn in_directory(path: &str, directory: &str) -> bool {
    path.strip_prefix(directory)
        .is_some_and(|file| !file.contains('/') && file.ends_with(".php") && file.contains('_'))
}

/// The application's state after its dump and migrations, and what reading them noted.
pub fn apply(application: &Application) -> (State, Vec<Value>) {
    let (mut state, included) = match &application.dump {
        Some((path, source)) => {
            let (state, dump) = dump::read(source, path);
            (state, dump.migrations)
        }
        None => (State::default(), Default::default()),
    };
    let mut migrations: Vec<&(String, String)> = application.migrations.iter().collect();
    migrations.sort_by(|a, b| migration_name(&a.0).cmp(migration_name(&b.0)).then(a.0.cmp(&b.0)));
    let mut read = Vec::new();
    for (path, source) in migrations {
        let name = migration_name(path);
        let applied = !included.contains(name);
        if applied && let Err(error) = migration::apply(&mut state, path, source) {
            state.unresolved.push(Unresolved {
                text: name.to_owned(),
                reason: format!("PHP Projections can't read: {error}"),
                origin: state::Origin {
                    source: path.clone(),
                    line: 1,
                },
            });
        }
        read.push(json!({"migration": name, "source": path, "applied": applied}));
    }
    (state, read)
}

fn listed(items: &[Unresolved]) -> Vec<Value> {
    items
        .iter()
        .map(|item| json!({"source": item.origin.source, "line": item.origin.line, "text": item.text, "reason": item.reason}))
        .collect()
}

/// The extraction of `applications`, and the diagnostics reading them gave.
pub fn extract(applications: &[Application]) -> (Value, Vec<String>) {
    let applied: Vec<(State, Vec<Value>)> = applications.iter().map(apply).collect();
    let states: Vec<(String, &State)> = applications
        .iter()
        .zip(&applied)
        .map(|(app, (state, _))| (app.root.clone(), state))
        .collect();
    let (entities, relationships) = build::extraction(&states);
    let mut diagnostics = Vec::new();
    let (mut unresolved, mut skipped) = (Vec::new(), Vec::new());
    for (state, _) in &applied {
        for item in &state.unresolved {
            diagnostics.push(format!(
                "{}:{}: not applied ({}): {}",
                item.origin.source, item.origin.line, item.reason, item.text
            ));
        }
        diagnostics.extend(state.notes.iter().cloned());
        unresolved.extend(listed(&state.unresolved));
        skipped.extend(listed(&state.skipped));
    }
    let described: Vec<Value> = applications
        .iter()
        .zip(&applied)
        .map(|(app, (_, migrations))| {
            json!({
                "path": app.root.trim_end_matches('/'),
                "dump": app.dump.as_ref().map(|(path, _)| path),
                "migrations": migrations,
            })
        })
        .collect();
    let mut limitations: Vec<String> = LIMITATIONS.iter().map(|l| (*l).to_owned()).collect();
    if !unresolved.is_empty() {
        limitations.push(format!(
            "{} statement{} not applied; metadata.unresolved lists each.",
            unresolved.len(),
            if unresolved.len() == 1 { " was" } else { "s were" }
        ));
    }
    let authority = if applications.iter().any(|a| a.dump.is_some()) {
        "Laravel schema dump and migrations, applied by Projections"
    } else {
        "Laravel migrations, applied by Projections"
    };
    let extraction = json!({
        "protocolVersion": 0,
        "schema": "database/v0",
        "entities": entities,
        "relationships": relationships,
        "metadata": {
            "framework": "laravel",
            "authority": authority,
            "applications": described,
            "unresolved": unresolved,
            "skipped": skipped,
            "limitations": limitations,
        },
    });
    (extraction, diagnostics)
}

/// The connection `config/database.php` makes the default when the environment doesn't set one: the fallback of its
/// `'default' => env('DB_CONNECTION', 'mysql')`, or a literal default.
pub fn default_connection(config: &str) -> Option<String> {
    let statements = parse(config, "config/database.php").ok()?;
    let returned = statements.iter().find_map(|s| match &s.kind {
        StmtKind::Return(Some(expr)) => Some(expr),
        _ => None,
    })?;
    let ExprKind::Array(items) = &returned.kind else { return None };
    let value = items.iter().find_map(|item| match &item.key.as_ref()?.kind {
        ExprKind::String { value, .. } if value == "default" => Some(&item.value),
        _ => None,
    })?;
    let literal = |expr: &projections_extractor_php_support::Expr| match &expr.kind {
        ExprKind::String {
            value,
            interpolated: false,
        } => Some(value.clone()),
        _ => None,
    };
    match &value.kind {
        ExprKind::Call { args, .. } => args.get(1).and_then(|arg| literal(&arg.value)),
        _ => literal(value),
    }
}

/// The schema dump an application starts from: its only `database/schema/*-schema.sql`, or, when it has several, the
/// default connection's.
fn dump_file(cx: &Context, files: &[String], root: &str) -> Result<Option<String>> {
    let directory = format!("{root}database/schema/");
    let dumps: Vec<&String> = files
        .iter()
        .filter(|f| {
            f.strip_prefix(&directory)
                .is_some_and(|file| !file.contains('/') && file.ends_with("-schema.sql"))
        })
        .collect();
    match dumps.as_slice() {
        [] => Ok(None),
        [only] => Ok(Some((*only).clone())),
        several => {
            let config = format!("{root}config/database.php");
            let connection = match files.contains(&config) {
                true => default_connection(&cx.read_source(&config)?),
                false => None,
            };
            let chosen = connection.map(|c| format!("{directory}{c}-schema.sql"));
            match chosen.filter(|c| several.contains(&c)) {
                Some(chosen) => Ok(Some(chosen)),
                None => anyhow::bail!(
                    "{root}database/schema holds dumps of several connections ({}); select one with inputs.dump",
                    several.iter().map(|f| f.as_str()).collect::<Vec<_>>().join(", ")
                ),
            }
        }
    }
}

pub fn collect(cx: &Context) -> Result<Value> {
    let (files, definition) = (cx.files()?, cx.definition());
    let inputs = &definition["inputs"];
    let roots: Vec<String> = match inputs.get("application") {
        Some(value) => {
            let root = text(value, "inputs.application")?.trim_matches('/').trim_start_matches("./");
            vec![if root.is_empty() || root == "." {
                String::new()
            } else {
                format!("{root}/")
            }]
        }
        None => {
            let read = |path: &str| cx.read_source(path).ok();
            laravel::applications(files, &read)
        }
    };
    let extra: Vec<String> = match inputs.get("paths") {
        Some(Value::String(path)) => vec![path.clone()],
        Some(value) => strings(value, "inputs.paths")?,
        None => Vec::new(),
    };
    let extra: Vec<String> = extra
        .iter()
        .map(|p| format!("{}/", p.trim_matches('/').trim_start_matches("./")))
        .collect();
    ensure!(
        roots.len() <= 1 || extra.is_empty(),
        "inputs.paths names migrations of one application; select it with inputs.application"
    );
    let mut applications = Vec::new();
    let mut listed = Vec::new();
    for root in &roots {
        let mut directories = vec![format!("{root}database/migrations/")];
        directories.extend(extra.iter().cloned());
        let paths: Vec<&String> = files
            .iter()
            .filter(|f| directories.iter().any(|d| in_directory(f, d)) && !laravel::ignored(f.strip_prefix(root.as_str()).unwrap_or(f)))
            .collect();
        let dump = match inputs.get("dump") {
            Some(value) => {
                let path = text(value, "inputs.dump")?.to_owned();
                cx.subject_exists(&path)?.then_some(path)
            }
            None => dump_file(cx, files, root)?,
        };
        listed.extend(paths.iter().map(|p| (*p).clone()));
        listed.extend(dump.iter().cloned());
        let migrations = paths
            .into_iter()
            .map(|path| Ok((path.clone(), cx.read_source(path)?)))
            .collect::<Result<Vec<_>>>()?;
        let dump = match dump {
            Some(path) => Some((path.clone(), cx.read_source(&path)?)),
            None => None,
        };
        if dump.is_some() || !migrations.is_empty() {
            applications.push(Application {
                root: root.clone(),
                dump,
                migrations,
            });
        }
    }
    // A revision before the application had migrations has no tables.
    let anchors: Vec<String> = match inputs.get("application") {
        Some(_) => {
            let root = roots.first().map_or("", String::as_str);
            vec![
                format!("{root}database/migrations/*.php"),
                format!("{root}database/schema/*-schema.sql"),
            ]
        }
        None => vec!["**/database/migrations/*.php".into(), "**/database/schema/*-schema.sql".into()],
    };
    let anchors: Vec<&str> = anchors.iter().map(String::as_str).collect();
    cx.subject_matches_any(&anchors, &listed)?;
    let (extraction, diagnostics) = extract(&applications);
    for diagnostic in diagnostics {
        cx.diagnose(&diagnostic);
    }
    database_extraction(extraction)
}

#[cfg(test)]
mod tests {
    use super::{default_connection, in_directory, migration_name};

    #[test]
    fn names_migrations_and_reads_the_default_connection() {
        assert!(in_directory(
            "database/migrations/2024_01_01_000000_create_users_table.php",
            "database/migrations/"
        ));
        assert!(!in_directory(
            "database/migrations/old/2020_01_01_000000_x.php",
            "database/migrations/"
        ));
        assert_eq!(
            migration_name("database/migrations/0001_01_01_000000_create_users_table.php"),
            "0001_01_01_000000_create_users_table"
        );
        assert_eq!(
            default_connection("<?php\nreturn [\n  'default' => env('DB_CONNECTION', 'pgsql'),\n];\n").as_deref(),
            Some("pgsql")
        );
        assert_eq!(
            default_connection("<?php return ['default' => 'sqlite'];").as_deref(),
            Some("sqlite")
        );
    }
}
