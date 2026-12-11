//! Sandboxed host for Projections' comparators.
//!
//! A custom comparator is a rules file ([`ComparatorModule::load_rules`]), run
//! by the rules interpreter, `rules.wasm`; the default comparator runs as
//! `default-comparator.wasm`. Both are Projections' own WebAssembly modules, and this
//! runtime is their sandbox: users don't supply modules.
//!
//! The modules share an internal ABI: **zero imports**, and the exports
//! `memory`, `projections_alloc(len: i32) -> i32` and
//! `projections_compare(ptr: i32, len: i32) -> i64`. The host writes the UTF-8
//! JSON input at the pointer returned by `projections_alloc`, calls
//! `projections_compare`, and reads the UTF-8 JSON output described by the packed
//! `(ptr << 32) | len` return value. The output is either a comparison or
//! `{"error": "message"}`. The interpreter also exports
//! `projections_rules_inspect`, which checks a rules file, and
//! `projections_rules_cover`, which compares with rule coverage
//! ([`ComparatorModule::compare_with_coverage`]), and the structural rules
//! entry points `projections_rules_enforce`, `projections_rules_record` and
//! `projections_rules_test`
//! ([`ComparatorModule::structural`]).
//!
//! Every run uses a fresh instance in a fresh store with no host functions, a
//! fuel (instruction) budget and a memory cap, so execution is deterministic and
//! bounded. Any trap, exceeded bound, malformed return value or malformed output
//! is an explicit [`ComparatorError`]; the host never substitutes another result.
//!
//! The runtime checks the input and output envelopes structurally. Validating a
//! comparison against both extractions is the Engine's responsibility.

mod digest;
mod envelope;
mod error;
mod limiter;
mod module;

pub use self::digest::{digest, interpreter_digest, rules_digest};
pub use self::error::ComparatorError;
pub use self::module::ComparatorModule;

/// The comparison protocol version this runtime speaks.
pub const PROTOCOL_VERSION: u64 = 0;
/// Name of the exported linear memory.
pub const MEMORY_EXPORT: &str = "memory";
/// Name of the exported allocator: `(len: i32) -> i32`.
pub const ALLOC_EXPORT: &str = "projections_alloc";
/// Name of the exported comparison entry point: `(ptr: i32, len: i32) -> i64`.
pub const COMPARE_EXPORT: &str = "projections_compare";

/// Default execution budget in Wasmi fuel units (roughly one per instruction).
///
/// In an optimized build this is roughly 30 seconds of a tight loop on a
/// current laptop. The default comparator spends well under it on a 10 MiB
/// input with 10,000 entities, 50,000 relationships and 10,000 changes.
pub const DEFAULT_FUEL: u64 = 100_000_000_000;
/// Default linear memory cap: 256 MiB.
pub const DEFAULT_MAX_MEMORY_BYTES: usize = 256 * 1024 * 1024;
/// Default input size cap: 32 MiB.
pub const DEFAULT_MAX_INPUT_BYTES: usize = 32 * 1024 * 1024;
/// Default output size cap: 32 MiB.
pub const DEFAULT_MAX_OUTPUT_BYTES: usize = 32 * 1024 * 1024;
/// The largest input [`Limits::for_input`] admits: two extractions at the
/// Engine's 128 MiB ceiling and 64 MiB more, as the default comparator reads.
pub const MAX_INPUT_BYTES: usize = 320 * 1024 * 1024;
/// The most linear memory [`Limits::for_input`] grants: a 32-bit module's 4 GiB.
pub const MAX_MEMORY_BYTES: usize = 4 * 1024 * 1024 * 1024;
/// Linear memory [`Limits::memory_for_input`] grants per byte of input.
///
/// A comparator holds an extraction's parsed JSON and its typed model, both
/// trees of small allocations, so its memory follows the number of items as
/// well as the bytes. The default comparator peaks at about 8 times the input
/// for a large Go module's public API (about 20,000 declarations and as many
/// relationships a side, 31 MB) and at most about 15 times for minimal items
/// in the numbers the Engine allows (up to 250,000 entities and 500,000
/// relationships a side). This rate leaves room over both. The item counts
/// are capped, so a larger input has larger items and needs less per byte,
/// and the 4 GiB cap covers the largest input.
pub const MEMORY_PER_INPUT_BYTE: usize = 24;
/// The largest output [`Limits::for_input`] admits.
pub const MAX_OUTPUT_BYTES: usize = 256 * 1024 * 1024;
/// Maximum elements per table. Tables are host-allocated, so they are bounded too.
pub const MAX_TABLE_ELEMENTS: usize = 1_000_000;
const MAX_TABLES: usize = 16;
const LISTED_IMPORTS: usize = 5;

const INPUT_FIELDS: [&str; 5] = ["protocolVersion", "before", "after", "baseline", "options"];
const COMPARISON_FIELDS: [&str; 7] = [
    "protocolVersion",
    "changes",
    "steps",
    "order",
    "reverseSteps",
    "variation",
    "metadata",
];

/// Bounds applied to one comparator run.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Limits {
    /// Fuel available to instantiation and the call; exhausting it stops the run.
    pub fuel: u64,
    /// Maximum size of the module's linear memory in bytes.
    pub max_memory_bytes: usize,
    /// Maximum size of the input JSON in bytes.
    pub max_input_bytes: usize,
    /// Maximum size of the output JSON in bytes.
    pub max_output_bytes: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            fuel: DEFAULT_FUEL,
            max_memory_bytes: DEFAULT_MAX_MEMORY_BYTES,
            max_input_bytes: DEFAULT_MAX_INPUT_BYTES,
            max_output_bytes: DEFAULT_MAX_OUTPUT_BYTES,
        }
    }
}

/// The rules comparator module's export that checks a rules file.
pub const RULES_INSPECT_EXPORT: &str = "projections_rules_inspect";
/// The rules comparator module's export that compares with rule coverage.
pub const RULES_COVER_EXPORT: &str = "projections_rules_cover";
/// The rules interpreter's export that enforces structural rules against one extraction.
pub const RULES_ENFORCE_EXPORT: &str = "projections_rules_enforce";
/// The rules interpreter's export that records structural rules' exceptions from one extraction.
pub const RULES_RECORD_EXPORT: &str = "projections_rules_record";
/// The rules interpreter's export that runs structural rules' tests.
pub const RULES_TEST_EXPORT: &str = "projections_rules_test";

/// Fuel for a rules comparison. The rules interpreter spends most of its
/// time allocating, which the interpreter runs slowly; a limit-sized
/// comparison (10,000 entities, 50,000 changed relationships) with a rule
/// evaluated for every change needs about 4 × 10¹¹. The rules' own cost
/// budget bounds their work deterministically; fuel only guards the
/// interpreter itself.
pub const DEFAULT_RULES_FUEL: u64 = 1_000_000_000_000;

impl Limits {
    /// The default limits for a rules comparator.
    pub fn rules() -> Self {
        Self {
            fuel: DEFAULT_RULES_FUEL,
            ..Self::default()
        }
    }

    /// These limits for an input of `bytes`, so a large extraction's
    /// comparison runs. Memory follows the input at every size
    /// ([`Limits::memory_for_input`]). An input over the input limit, up to
    /// [`MAX_INPUT_BYTES`], also grows fuel and output in proportion to how
    /// many times over it is, with output capped at [`MAX_OUTPUT_BYTES`]; an
    /// input within it keeps them, which is never less per byte.
    pub fn for_input(self, bytes: usize) -> Self {
        let max_memory_bytes = self.memory_for_input(bytes);
        if bytes <= self.max_input_bytes || self.max_input_bytes == 0 {
            return Self { max_memory_bytes, ..self };
        }
        let scale = bytes.div_ceil(self.max_input_bytes);
        Self {
            fuel: self.fuel.saturating_mul(scale as u64),
            max_memory_bytes,
            max_input_bytes: MAX_INPUT_BYTES,
            max_output_bytes: self.max_output_bytes.saturating_mul(scale).min(MAX_OUTPUT_BYTES),
        }
    }

    /// The memory limit for an input of `bytes`: [`MEMORY_PER_INPUT_BYTE`] for
    /// every byte, up to [`MAX_MEMORY_BYTES`], and never less than these
    /// limits' own. It grows continuously with the input, so no input size
    /// gets less memory per byte than a slightly larger one.
    pub fn memory_for_input(self, bytes: usize) -> usize {
        let needed = bytes.saturating_mul(MEMORY_PER_INPUT_BYTE).min(MAX_MEMORY_BYTES);
        self.max_memory_bytes.max(needed)
    }
}

/// The custom section in which the rules interpreter's build records its
/// identity, a digest of the source it was built from.
pub const INTERPRETER_SECTION: &str = "projections.interpreter";

/// Whether `path` names a comparator file: `comparator.yaml` (a projection
/// folder's) or `<name>.comparator.yaml`, or either as `.yml`.
pub fn is_comparator_file(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    ["comparator.yaml", "comparator.yml"]
        .iter()
        .any(|file| name == *file || name.ends_with(&format!(".{file}")))
}
