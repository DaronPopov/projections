use projections_extractor_sdk::{LabelFormat, label_format, label_parts};
use serde_json::json;

#[test]
fn label_parts_join_into_the_label_and_one_format_is_declared_whole() {
    let route = json!({"id": "r", "kind": "route", "label": "", "labelFormat": "code"});
    let mixed = label_parts(
        route.clone(),
        &[
            (LabelFormat::Text, "GET"),
            (LabelFormat::Text, " "),
            (LabelFormat::Code, "/users"),
            (LabelFormat::Code, ""),
        ],
    );
    assert_eq!(
        mixed,
        json!({"id": "r", "kind": "route", "label": "GET /users",
            "labelParts": [{"text": "GET ", "format": "text"}, {"text": "/users", "format": "code"}]})
    );
    let whole = label_parts(mixed, &[(LabelFormat::Text, "Every "), (LabelFormat::Text, "6 h")]);
    assert_eq!(
        whole,
        json!({"id": "r", "kind": "route", "label": "Every 6 h", "labelFormat": "text"})
    );
    assert_eq!(label_parts(whole, &[]), json!({"id": "r", "kind": "route", "label": ""}));
    assert_eq!(
        label_format(json!({"label": "x"}), LabelFormat::Text),
        json!({"label": "x", "labelFormat": "text"})
    );
}

#[test]
fn the_engine_accepts_what_label_parts_writes() {
    let entity = label_parts(
        json!({"id": "r", "kind": "route"}),
        &[(LabelFormat::Text, "GET "), (LabelFormat::Code, "/users")],
    );
    let extraction = json!({"protocolVersion": 0, "schema": "graph/v0", "entities": [entity], "relationships": []});
    let response = projections_engine::normalize(&extraction, "").unwrap();
    assert_eq!(response["entities"][0]["labelParts"][1]["text"], "/users");
}
