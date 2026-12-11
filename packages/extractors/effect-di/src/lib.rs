//! Static extraction of Effect's service Layers using the project's TypeScript compiler.

use anyhow::Result;
use projections_extractor_sdk::{Access, Context, Descriptor, Determinism, Program, Trust};
use serde_json::{Value, json};

pub const ID: &str = "effect-di";
const SCHEMA: &str = "architecture/v0";
const VOCABULARY: &str = "dependency-injection/v0";

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: "Effect dependency injection",
        description: "Effect services, Layer registrations and their typed dependencies",
        schema: SCHEMA,
        renderer: "dependency-injection",
        trust: Trust::None,
        access: Access::Checkout,
        determinism: Determinism::Environmental,
        inputs: json!({"tsconfig":"TypeScript configuration path; defaults to the project's tsconfig.json"}),
        template_inputs: None,
        template_execution: None,
        detects: &["package.json", "**/package.json"],
    }
}

pub fn requires_trust(_inputs: &Value) -> bool {
    false
}

pub fn relevance(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::*;
    let mut paths = named(inputs, &["tsconfig"]);
    paths.extend(under(
        ".",
        &[
            "**/*.ts",
            "**/*.tsx",
            "**/*.mts",
            "**/*.cts",
            "**/package.json",
            "**/tsconfig*.json",
        ],
    ));
    paths
}

pub fn programs(_inputs: &Value) -> Vec<Program> {
    vec![Program::fixed("node", projections_extractor_typescript_support::INSTALL_NODE)]
}

pub fn collect(cx: &Context) -> Result<Value> {
    let mut state = match projections_extractor_typescript_support::present_inputs(cx)? {
        Some(request) => {
            let mut state = projections_extractor_typescript_support::node_helper_with(cx, &request)?;
            state["presence"] = json!("present");
            state
        }
        None => projections_extractor_sdk::extraction(SCHEMA, vec![], vec![], None),
    };
    state["vocabularies"] = json!([VOCABULARY]);
    Ok(state)
}
