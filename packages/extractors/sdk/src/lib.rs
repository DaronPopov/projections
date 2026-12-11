//! Write Projections extractors in Rust: the extractor request and process,
//! repository paths and extraction values. Every built-in extractor is written
//! with this crate and nothing else from Projections; see the README.

pub mod apart;
mod context;
mod descriptor;
mod entry;
mod generation;
mod lines;
mod paths;
mod process;
pub mod relevance;
mod report;
mod source;
#[cfg(feature = "testing")]
pub mod testing;
mod values;
mod yaml;

pub use context::{ComparisonRequest, Context, Invocation, MAX_REQUEST_BYTES, MAX_UPSTREAM_BYTES, execute, execute_reporting, run};
pub use descriptor::{Access, Descriptor, Determinism, Program, Trust};
pub use entry::{main, serve};
pub use generation::{Basis, Generations, MAX_BASIS_PART_BYTES, MAX_BASIS_PARTS, basis_digest, sha256};
pub use lines::{KeyLines, json_pointer};
pub use paths::{
    Scratch, basename, canonical, exported_path, glob, globs, parent, path, project_path, read_file, read_json, read_source, relative_path,
    repository_files, repository_path, slashed, windows_reason, without_bom,
};
pub use process::{DEFAULT_STDOUT, Failure, MAX_STDERR, MAX_STDOUT, Output, TooMuchOutput, spawn, spawn_bounded, tool_failure};
/// Token estimates, from the reference estimator: `estimate_tokens(text, version, family)`, the versions it ships and
/// the newest of them. [`Context::estimate_tokens`] takes the version from the definition's `tokens`.
pub use projections_tokens::{
    Estimate as TokenEstimate, TokensError, estimate as estimate_tokens, latest as latest_token_estimator, versions as token_estimators,
};
pub use report::{Diagnostic, Failed, MAX_WARNINGS, fail, failure_report, read_failure_report, take_warnings};
pub use source::{FileEntry, within};
pub use values::{
    LabelFormat, array, database_extraction, exported, extraction, input, key, label_format, label_parts, normalize_extraction, object,
    parse_json, percent, pre_exported_schema, relationship, review, stable, strings, text, unique_relationships,
};
pub use yaml::{parse_yaml, parse_yaml_documents};
