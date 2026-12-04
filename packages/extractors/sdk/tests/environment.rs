//! What a tool an extractor runs receives without the definition granting it.

use projections_extractor_sdk::Context;
use serde_json::json;
use std::collections::BTreeMap;

#[test]
fn tools_get_the_runners_temporary_directory_without_a_grant() {
    let root = tempfile::tempdir().unwrap();
    let request = json!({"protocolVersion": 0,
        "projection": {"id": "t", "definition": {"id": "t", "extractor": "t", "renderer": "graph"}},
        "repository": {"mode": "materialized", "root": root.path(),
            "revision": {"kind": "commit", "ref": "0".repeat(40), "commit": "0".repeat(40), "dirty": false}},
        "capabilities": {"trusted": false, "network": false}});
    let process = BTreeMap::from(
        [
            ("TMPDIR", "/run/extraction"),
            ("TMP", "/run/extraction"),
            ("TEMP", "/run/extraction"),
            ("HOME", "/home/dev"),
        ]
        .map(|(name, value)| (name.to_owned(), value.to_owned())),
    );
    let cx = Context::new("t", request).unwrap().with_environment(process);
    let environment = cx.environment(&[]);
    for name in ["TMPDIR", "TMP", "TEMP"] {
        assert_eq!(environment[name], "/run/extraction", "{name}");
    }
    assert!(!environment.contains_key("HOME"), "only what the definition grants");
}
