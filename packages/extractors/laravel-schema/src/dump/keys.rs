//! Table constraints and MySQL's index items: primary keys, unique keys, indexes and foreign keys.

use super::*;

/// Reads a `FOREIGN KEY (...) REFERENCES t (...) ON DELETE ...` clause from `at`.
pub(super) fn foreign_key(item: &[Token], at: &mut usize, name: Option<String>, table: &str, origin: &Origin) -> Option<ForeignKey> {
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
pub(super) fn constraint(table: &mut Table, item: &[Token], origin: &Origin) -> bool {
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
