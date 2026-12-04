//! The doctor's workspace item.

use serde_json::Value;

/// The workspace strategy, and how many workspaces are kept or, when they
/// couldn't be listed, why: a failed listing warns rather than counting none.
pub(super) fn item(report: &Value) -> Value {
    let workspace = &report["workspace"];
    match (workspace["strategy"].as_str(), report["workspacesError"].as_str()) {
        (Some(strategy), None) => super::item(
            "pass",
            "Workspace",
            format!(
                "{strategy} ({}: {}); {} kept",
                workspace["source"].as_str().unwrap_or_default(),
                workspace["reason"].as_str().unwrap_or_default(),
                report["workspaces"].as_array().map_or(0, Vec::len)
            ),
        ),
        (Some(strategy), Some(error)) => super::item(
            "warn",
            "Workspace",
            format!("{strategy}; the kept workspaces couldn't be listed: {error}"),
        ),
        (None, _) => super::item("warn", "Workspace", workspace["error"].as_str().unwrap_or("unknown")),
    }
}
