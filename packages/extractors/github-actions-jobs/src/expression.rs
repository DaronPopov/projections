//! The one kind of `${{ … }}` expression a declaration can evaluate: a matrix value, such as `${{ matrix.os }}`.

use serde_json::{Map, Value};

/// Whether `text` holds an expression at all.
pub fn has_expression(text: &str) -> bool {
    text.contains("${{")
}

/// `text` with every `${{ matrix.<key> }}` replaced by the run's value; every other expression stays as written, so
/// what only a run can know is never guessed. A key the run doesn't have reads as empty, as it does at run time.
pub fn evaluate(text: &str, values: &Map<String, Value>) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(start) = rest.find("${{") {
        let Some(length) = rest[start + 3..].find("}}") else { break };
        let end = start + 3 + length + 2;
        out.push_str(&rest[..start]);
        let inner = rest[start + 3..start + 3 + length].trim();
        match matrix_path(inner).and_then(|path| lookup(values, &path)) {
            Some(value) => out.push_str(&value),
            None => out.push_str(&rest[start..end]),
        }
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

/// The matrix keys an expression's text refers to, in order (`matrix.os`, `matrix['os']`).
pub fn matrix_keys(text: &str) -> Vec<String> {
    let mut keys = vec![];
    let mut rest = text;
    while let Some(start) = rest.find("${{") {
        let Some(length) = rest[start + 3..].find("}}") else { break };
        if let Some(path) = matrix_path(rest[start + 3..start + 3 + length].trim())
            && !keys.contains(&path[0])
        {
            keys.push(path[0].clone());
        }
        rest = &rest[start + 3 + length + 2..];
    }
    keys
}

/// `matrix.os`, `matrix.config.runner` or `matrix['os']` as its keys; anything else (an operator, a function, another
/// context) is no matrix path.
fn matrix_path(expression: &str) -> Option<Vec<String>> {
    let mut rest = expression.strip_prefix("matrix")?;
    let mut keys = vec![];
    while !rest.is_empty() {
        if let Some(after) = rest.strip_prefix('.') {
            let end = after
                .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-'))
                .unwrap_or(after.len());
            if end == 0 {
                return None;
            }
            keys.push(after[..end].to_owned());
            rest = &after[end..];
        } else {
            let after = rest.strip_prefix('[')?;
            let quote = after.chars().next()?;
            if quote != '\'' && quote != '"' {
                return None;
            }
            let close = after[1..].find(quote)?;
            keys.push(after[1..1 + close].to_owned());
            rest = after[1 + close + 1..].strip_prefix(']')?;
        }
    }
    (!keys.is_empty()).then_some(keys)
}

/// A property, matched as Actions matches them: exactly, else ignoring case.
fn property<'a>(map: &'a Map<String, Value>, key: &str) -> Option<&'a Value> {
    map.get(key)
        .or_else(|| map.iter().find(|(name, _)| name.eq_ignore_ascii_case(key)).map(|(_, value)| value))
}

/// A matrix value as text, as an expression in a string reads it; an object or array has no text of its own.
fn lookup(values: &Map<String, Value>, path: &[String]) -> Option<String> {
    let mut current = property(values, &path[0]);
    for key in &path[1..] {
        current = match current {
            Some(Value::Object(map)) => property(map, key),
            _ => None,
        };
    }
    match current {
        None | Some(Value::Null) => Some(String::new()),
        Some(Value::String(text)) => Some(text.clone()),
        Some(Value::Bool(value)) => Some(value.to_string()),
        Some(Value::Number(number)) => Some(number.to_string()),
        Some(_) => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn values(value: Value) -> Map<String, Value> {
        value.as_object().unwrap().clone()
    }

    #[test]
    fn matrix_values_are_substituted_and_other_expressions_kept() {
        let run = values(json!({"os": "macos-15", "node": 20, "config": {"runner": "arm"}, "lts": true}));
        assert_eq!(
            evaluate(
                "Build on ${{matrix.os}} / ${{ matrix['node'] }} ${{ matrix.config.runner }} ${{ matrix.LTS }}",
                &run
            ),
            "Build on macos-15 / 20 arm true"
        );
        assert_eq!(evaluate("${{ matrix.missing }}x", &run), "x");
        assert_eq!(
            evaluate("${{ github.ref }} ${{ matrix.os == 'a' && 'b' || 'c' }} ${{ matrix.config }}", &run),
            "${{ github.ref }} ${{ matrix.os == 'a' && 'b' || 'c' }} ${{ matrix.config }}"
        );
        assert_eq!(evaluate("unterminated ${{ matrix.os", &run), "unterminated ${{ matrix.os");
    }

    #[test]
    fn matrix_keys_are_read_in_order_once() {
        assert_eq!(
            matrix_keys("${{matrix.os}} ${{ matrix.label }} ${{ github.sha }} ${{ matrix.os }}"),
            ["os", "label"]
        );
    }
}
