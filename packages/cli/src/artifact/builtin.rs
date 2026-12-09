//! Built-in comparators: comparator files that ship with the CLI, named in a definition by ID
//! (`"comparator": "api-compatibility"`) the way a built-in renderer is (`"renderer": "api"`). They run exactly like
//! a repository's comparator file, in the rules interpreter's sandbox, so nothing is copied into the repository to
//! fall behind the CLI's rule fixes. Their classifications inform review; they never decide whether CI passes.

use anyhow::Result;
use serde_json::{Value, json};

use super::{FieldError, fields, object, parse};

/// A comparator file embedded in this executable, identified by its ID.
#[derive(Debug)]
pub struct BuiltinComparator {
    /// What a definition names it by, and the comparator ID its comparisons record.
    pub id: &'static str,
    /// The comparator file's bytes.
    pub rules: &'static [u8],
}

/// Every built-in comparator. The definition schema lists the same IDs (`BUILTIN_COMPARATORS` in
/// `@githubnext/projections-schemas`), which a test keeps in step.
pub const BUILTIN_COMPARATORS: &[BuiltinComparator] = &[BuiltinComparator {
    id: "api-compatibility",
    rules: include_bytes!("../../../comparators/api-compatibility/api-compatibility.comparator.yaml"),
}];

/// The built-in comparator `id` names, if any.
pub fn builtin_comparator(id: &str) -> Option<&'static BuiltinComparator> {
    BUILTIN_COMPARATORS.iter().find(|comparator| comparator.id == id)
}

/// The built-in comparator a definition names: as a string that is a built-in's ID, or as `{"builtin": "<id>"}`.
/// A string ending in `.comparator.yaml` or `.comparator.yml` names a comparator file instead.
pub fn definition_builtin(definition: &Value) -> Option<&'static BuiltinComparator> {
    let comparator = &definition["comparator"];
    comparator
        .as_str()
        .or_else(|| comparator["builtin"].as_str())
        .and_then(builtin_comparator)
}

/// The IDs of every built-in comparator, for messages: `api-compatibility`.
pub fn builtin_comparator_ids() -> String {
    BUILTIN_COMPARATORS
        .iter()
        .map(|comparator| format!("`{}`", comparator.id))
        .collect::<Vec<_>>()
        .join(", ")
}

/// A definition's `comparator` when it names a built-in comparator: a string that is a built-in's ID, kept as it is
/// (the form explore proposes and adopt writes, like a built-in renderer's name), or an object with `builtin`,
/// normalized to `{"builtin": "<id>", "options"?}`. `None` for any other comparator.
pub(super) fn normalized_builtin(comparator: &Value) -> Result<Option<Value>> {
    if let Some(builtin) = comparator.as_str().and_then(builtin_comparator) {
        return Ok(Some(json!(builtin.id)));
    }
    let Some(id) = comparator.get("builtin") else {
        return Ok(None);
    };
    object(comparator, "comparator")?;
    fields(comparator, &["builtin", "options"], "comparator")?;
    let builtin = id.as_str().and_then(builtin_comparator).ok_or_else(|| FieldError {
        pointer: "/comparator/builtin".to_owned(),
        message: format!("comparator.builtin must name a built-in comparator: {}", builtin_comparator_ids()),
    })?;
    let mut normalized = json!({"builtin": builtin.id});
    if let Some(options) = comparator.get("options") {
        let options = parse(&serde_json::to_string(options)?)?;
        object(&options, "comparator.options")?;
        normalized["options"] = options;
    }
    Ok(Some(normalized))
}

/// The built-in comparators a field may name instead of a comparator file, for its error message: only the string
/// form, `comparator`, names either (`comparator.file` is always a file).
pub(super) fn builtin_alternative(label: &str) -> String {
    if label == "comparator" {
        format!("a built-in comparator ({}) or ", builtin_comparator_ids())
    } else {
        String::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_definition_names_a_built_in_comparator_by_id_in_either_form() {
        for comparator in [json!("api-compatibility"), json!({"builtin": "api-compatibility", "options": {}})] {
            let named = definition_builtin(&json!({"comparator": comparator})).map(|builtin| builtin.id);
            assert_eq!(named, Some("api-compatibility"), "{comparator}");
        }
        for comparator in [
            json!("tools/api-compatibility.comparator.yaml"),
            json!({"file": "api-compatibility.comparator.yaml"}),
            json!({}),
            json!("no-such-comparator"),
        ] {
            assert!(definition_builtin(&json!({"comparator": comparator})).is_none(), "{comparator}");
        }
    }

    #[test]
    fn every_built_in_comparator_is_a_valid_comparator_file() {
        let Ok(interpreter) = crate::artifact::rules_interpreter() else {
            // A build without the rules module embedded can't check comparator files; the CLI's tests do.
            return;
        };
        for comparator in BUILTIN_COMPARATORS {
            projections_comparator_runtime::ComparatorModule::rules(&interpreter, comparator.rules)
                .unwrap_or_else(|error| panic!("{} is invalid: {error}", comparator.id));
        }
    }

    #[test]
    fn the_definition_schema_lists_every_built_in_comparator() {
        let schema: Value =
            serde_json::from_str(include_str!("../../../schemas/schemas/definition/v0.json")).expect("the definition schema");
        let listed = &schema["$defs"]["builtinComparator"]["enum"];
        let ids: Vec<&str> = BUILTIN_COMPARATORS.iter().map(|comparator| comparator.id).collect();
        assert_eq!(listed, &json!(ids));
    }
}
