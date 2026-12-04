//! The lockfiles: uv's `uv.lock`, Poetry's `poetry.lock`, PDM's `pdm.lock`,
//! and pinned requirements files.

pub(crate) mod pdm;
pub(crate) mod poetry;
pub(crate) mod requirements;
pub(crate) mod uv;

use anyhow::{Context as _, Result};
use serde_json::Value;

/// A TOML document as JSON values.
pub(crate) fn toml(text: &str, file: &str) -> Result<Value> {
    toml::from_str::<Value>(text).with_context(|| format!("{file} is not valid TOML"))
}

/// The strings of an optional array.
pub(crate) fn strings(value: &Value) -> Vec<String> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect()
}
