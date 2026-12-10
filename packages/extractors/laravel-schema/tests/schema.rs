//! `helpdesk/v1` and `v2` are a Laravel 11 helpdesk's migrations a few changes apart; `squashed` is an application
//! whose early migrations were squashed with `php artisan schema:dump`. The renderer scenario's fixtures are the golden
//! extractions; regenerate them with `PROJECTIONS_UPDATE_GOLDEN=1 cargo test -p projections-extractor-laravel-schema`.

use projections_extractor_laravel_schema::collect;
use projections_extractor_sdk::testing::{self, golden};
use projections_extractor_sdk::{normalize_extraction, repository_files};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").canonicalize().unwrap()
}

fn extract(root: &Path, inputs: Value) -> Value {
    extract_diagnosed(root, inputs).0
}

/// The extraction and the diagnostics it gave.
fn extract_diagnosed(root: &Path, inputs: Value) -> (Value, String) {
    let files = repository_files(root).unwrap();
    let definition = json!({"id": "schema", "extractor": "laravel-schema", "inputs": inputs});
    let cx = testing::context(root, definition).with_files(files);
    let extraction = testing::extract(&cx, collect).unwrap();
    (extraction, cx.diagnostics())
}

/// Each table's columns as `table.column type`, `?` when nullable and `= default` when it has one, and its keys.
fn summary(extraction: &Value) -> Vec<String> {
    let entities = extraction["entities"].as_array().unwrap();
    let label = |id: &str| {
        entities
            .iter()
            .find(|e| e["id"] == id)
            .map(|e| e["label"].as_str().unwrap().to_owned())
            .unwrap_or_else(|| id.to_owned())
    };
    entities
        .iter()
        .filter_map(|entity| {
            let data = &entity["data"];
            let table = data["table"].as_str().map(label).unwrap_or_default();
            match entity["kind"].as_str()? {
                "column" => Some(format!(
                    "{table}.{} {}{}{}{}",
                    entity["label"].as_str()?,
                    data["type"].as_str()?,
                    if data["nullable"] == true { "?" } else { "" },
                    if data["primaryKey"] == true { " PK" } else { "" },
                    if data["hasDefault"] == true {
                        format!(" = {}", data["default"])
                    } else {
                        String::new()
                    },
                )),
                "constraint" => Some(format!(
                    "{table} {} {} ({}){}",
                    data["type"].as_str()?,
                    entity["label"].as_str()?,
                    data["columns"]
                        .as_array()?
                        .iter()
                        .filter_map(Value::as_str)
                        .collect::<Vec<_>>()
                        .join(", "),
                    match data["target"].as_str() {
                        Some(target) => format!(" -> {}({})", label(target), data["references"][0].as_str().unwrap_or("")),
                        None => String::new(),
                    }
                )),
                _ => None,
            }
        })
        .collect()
}

#[test]
fn applies_migrations_in_order_as_laravel_s_schema_builder_does() {
    let extraction = extract(&fixtures().join("helpdesk/v2"), json!({}));
    assert_eq!(extraction["presence"], "present");
    let summary = summary(&extraction);
    for expected in [
        // `id()` is an auto-incrementing unsigned big integer, the table's key.
        "users.id unsignedBigInteger PK",
        // `->after('email')` places the column; `rememberToken()` is a nullable string(100).
        "users.locale string(5) = \"en\"",
        "users.remember_token string(100)?",
        "users.last_seen_at timestamp?",
        "users index users_last_seen_at_index (last_seen_at)",
        "password_reset_tokens.email string(255) PK",
        // `constrained()` references the table the column names, pluralized; `nullOnDelete()` keeps the column.
        "tickets.category_id unsignedBigInteger?",
        "tickets foreign-key tickets_category_id_foreign (category_id) -> categories(id)",
        "tickets foreign-key tickets_assignee_id_foreign (assignee_id) -> users(id)",
        // `->change()` replaces the column's definition.
        "tickets.status enum('open', 'pending', 'on_hold', 'closed') = \"open\"",
        "tickets.priority unsignedTinyInteger = 3",
        "tickets fulltext tickets_title_body_fulltext (title, body)",
        // `foreignIdFor(Ticket::class)` is `ticket_id`, referencing the model's table.
        "comments foreign-key comments_ticket_id_foreign (ticket_id) -> tickets(id)",
        "comments.is_internal boolean = false",
        // A renamed table keeps its indexes' names, and keys to it follow it.
        "labels unique tags_name_unique (name)",
        "tag_ticket primary-key tag_ticket_tag_id_ticket_id_primary (tag_id, ticket_id)",
        "tag_ticket foreign-key tag_ticket_tag_id_foreign (tag_id) -> labels(id)",
        "attachments.id uuid PK",
        "attachments.content_type string(127)?",
        "attachments index attachments_attachable_type_attachable_id_index (attachable_type, attachable_id)",
        "ticket_events.id char(26) PK",
        "ticket_events.actor_id unsignedBigInteger?",
        "ticket_events.occurred_at timestamp = \"CURRENT_TIMESTAMP\"",
        "categories unique categories_team_id_name_unique (team_id, name)",
    ] {
        assert!(summary.contains(&expected.to_owned()), "{expected} not in {summary:#?}");
    }
    for gone in ["attachments.mime_type", "comments.internal", "tags."] {
        assert!(!summary.iter().any(|line| line.starts_with(gone)), "{gone} in {summary:#?}");
    }
    // Columns keep the order the migrations give them.
    let tickets: Vec<&str> = summary
        .iter()
        .filter_map(|line| line.strip_prefix("tickets."))
        .map(|line| line.split(' ').next().unwrap())
        .collect();
    assert_eq!(
        tickets,
        [
            "id",
            "team_id",
            "category_id",
            "assignee_id",
            "title",
            "body",
            "status",
            "priority",
            "first_response_at",
            "created_at",
            "updated_at",
            "deleted_at"
        ]
    );
}

#[test]
fn what_it_cannot_apply_is_listed_and_diagnosed() {
    let (extraction, diagnostics) = extract_diagnosed(&fixtures().join("helpdesk/v2"), json!({}));
    let unresolved = &extraction["metadata"]["unresolved"];
    assert_eq!(unresolved.as_array().unwrap().len(), 1, "{unresolved}");
    assert_eq!(unresolved[0]["reason"], "runs SQL, which Projections doesn't interpret");
    assert_eq!(unresolved[0]["line"], 16);
    let skipped = &extraction["metadata"]["skipped"];
    assert_eq!(skipped[0]["reason"], "changes rows, not the schema");
    assert!(diagnostics.contains("not applied (runs SQL"), "{diagnostics}");
}

#[test]
fn a_schema_dump_is_the_start_and_only_later_migrations_apply() {
    let extraction = extract(&fixtures().join("squashed"), json!({}));
    let summary = summary(&extraction);
    // The dump's tables, with SQL types read back as Blueprint types, and MySQL's index on a key left out.
    for expected in [
        "teams.id unsignedBigInteger PK",
        "teams.name string(120)",
        "teams.created_at timestamp?",
        "tickets.status enum('open', 'pending', 'closed') = \"open\"",
        "tickets.priority unsignedTinyInteger = 3",
        "tickets.closed_at timestamp?",
        "tickets foreign-key tickets_team_id_foreign (team_id) -> teams(id)",
    ] {
        assert!(summary.contains(&expected.to_owned()), "{expected} not in {summary:#?}");
    }
    // The dump holds create_tickets_table, so it isn't run again: its `body` column isn't in the dump's table.
    assert!(!summary.iter().any(|line| line.starts_with("tickets.body")), "{summary:#?}");
    assert!(
        !summary.iter().any(|line| line.contains("tickets_team_id_status_index")),
        "{summary:#?}"
    );
    let migrations = &extraction["metadata"]["applications"][0]["migrations"];
    assert_eq!(migrations[0]["applied"], false);
    assert_eq!(migrations[1]["applied"], true);
    // The dump's trigger isn't a table, key or index: it is listed.
    let unresolved = extraction["metadata"]["unresolved"].as_array().unwrap();
    assert_eq!(unresolved.len(), 1, "{unresolved:?}");
    assert!(unresolved[0]["text"].as_str().unwrap().starts_with("CREATE TRIGGER"));
}

#[test]
fn applications_are_found_by_their_framework_and_a_revision_without_migrations_is_absent() {
    let root = tempfile::tempdir().unwrap();
    let write = |path: &str, text: &str| {
        let full = root.path().join(path);
        std::fs::create_dir_all(full.parent().unwrap()).unwrap();
        std::fs::write(full, text).unwrap();
    };
    write("api/composer.json", r#"{"require": {"laravel/framework": "^11.0"}}"#);
    write(
        "api/database/migrations/2024_01_01_000000_create_notes_table.php",
        "<?php\nreturn new class extends Illuminate\\Database\\Migrations\\Migration {\n    public function up(): void\n    {\n        Schema::create('notes', function ($table) {\n            $table->id();\n            $table->string('body');\n        });\n    }\n};\n",
    );
    // A package's migrations, not an application's.
    write("packages/audit/composer.json", r#"{"require": {"illuminate/database": "^11.0"}}"#);
    write(
        "packages/audit/database/migrations/2024_01_01_000000_create_audits_table.php",
        "<?php\n",
    );
    let extraction = extract(root.path(), json!({}));
    let ids: Vec<&str> = extraction["entities"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["kind"] == "table")
        .map(|e| e["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["table:api/notes"]);
    let empty = tempfile::tempdir().unwrap();
    assert_eq!(extract(empty.path(), json!({}))["presence"], "absent");
}

/// The `database` renderer's scenario fixtures are these revisions' extractions, as the runner normalizes them.
#[test]
fn the_database_renderer_scenario_is_this_extractor_s_output() {
    let renderer = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../renderers/database/fixtures");
    for (revision, name) in [("v1", "laravel-helpdesk-before.json"), ("v2", "laravel-helpdesk-after.json")] {
        let extraction = normalize_extraction(&extract(&fixtures().join("helpdesk").join(revision), json!({}))).unwrap();
        golden(&renderer.join(name), &extraction);
    }
}
