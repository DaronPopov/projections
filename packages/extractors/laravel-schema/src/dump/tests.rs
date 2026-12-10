use super::read;
use crate::columns::shown_type;

#[test]
fn reads_mysql_and_postgres_dumps() {
    let mysql = concat!(
        "/*!40101 SET NAMES utf8 */;\n",
        "DROP TABLE IF EXISTS `users`;\n",
        "CREATE TABLE `users` (\n",
        "  `id` bigint unsigned NOT NULL AUTO_INCREMENT,\n",
        "  `name` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,\n",
        "  `active` tinyint(1) NOT NULL DEFAULT '1',\n",
        "  `created_at` timestamp NULL DEFAULT NULL,\n",
        "  PRIMARY KEY (`id`),\n",
        "  UNIQUE KEY `users_name_unique` (`name`)\n",
        ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;\n",
        "CREATE TABLE `posts` (\n",
        "  `id` bigint unsigned NOT NULL AUTO_INCREMENT,\n",
        "  `user_id` bigint unsigned NOT NULL,\n",
        "  PRIMARY KEY (`id`),\n",
        "  KEY `posts_user_id_foreign` (`user_id`),\n",
        "  CONSTRAINT `posts_user_id_foreign` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE\n",
        ");\n",
        "INSERT INTO `migrations` VALUES (1,'0001_01_01_000000_create_users_table',1);\n",
        "CREATE TRIGGER t BEFORE INSERT ON users FOR EACH ROW SET NEW.name = 'x';\n",
    );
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

    let pg = concat!(
        "SET statement_timeout = 0;\n",
        "CREATE TABLE public.users (\n",
        "    id bigint NOT NULL,\n",
        "    status character varying(255) DEFAULT 'draft'::character varying NOT NULL,\n",
        "    amount numeric(8,2)\n",
        ");\n",
        "CREATE SEQUENCE public.users_id_seq START WITH 1;\n",
        "ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);\n",
        "ALTER TABLE ONLY public.users\n",
        "    ADD CONSTRAINT users_pkey PRIMARY KEY (id);\n",
        "CREATE INDEX users_status_index ON public.users USING btree (status);\n",
        "COPY public.migrations (id, migration, batch) FROM stdin;\n",
        "1\t0001_01_01_000000_create_users_table\t1\n",
        "\\.\n",
    );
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
