//! Which of the environment's prepare steps a proposal runs: those of its own ecosystem, when explore can tell, and
//! whether it then needs `--trust` for them.

use crate::environment::Step;
use serde_json::{Value, json};
use std::path::Path;

/// For each candidate whose extractor reads a checkout, given the prepare steps the project's environment declares:
/// the steps it runs, in `execution.prepare` when explore can tell that only some apply, and in `prepares`, with
/// `requiresTrust`, since they run repository code. A built-in that only reads files runs none.
pub(super) fn scope(root: &Path, candidates: &mut [Value]) {
    let steps = super::typescript::prepare_steps(&crate::project::directory(root));
    if steps.is_empty() {
        return;
    }
    for candidate in candidates {
        let extractor = candidate["extractor"].as_str().unwrap_or_default();
        if crate::extractors::reads_files_only(extractor, &candidate["definition"]["inputs"]) {
            continue;
        }
        if candidate["definition"]["execution"]["prepare"].is_null()
            && let Some(own) = own_steps(extractor, &steps).filter(|own| own.len() < steps.len())
        {
            if !candidate["definition"]["execution"].is_object() {
                candidate["definition"]["execution"] = json!({});
            }
            candidate["definition"]["execution"]["prepare"] = json!(own);
        }
        let ids: Vec<&str> = crate::environment::selected(&candidate["definition"], &steps)
            .iter()
            .map(|step| step.id.as_str())
            .collect();
        if !ids.is_empty() {
            candidate["requiresTrust"] = json!(true);
            candidate["prepares"] = json!(ids);
        }
    }
}

/// The steps of `extractor`'s own ecosystem, by the program each runs (`npm ci` installs Node packages, `uv sync`
/// Python's); None where explore can't tell: an extractor it knows no ecosystem of, or a step whose program it
/// doesn't know (a shell script, `make`), which may prepare anything.
fn own_steps<'a>(extractor: &str, steps: &'a [Step]) -> Option<Vec<&'a str>> {
    let ecosystem = ecosystem_of(extractor)?;
    let mut own = Vec::new();
    for step in steps {
        if program_ecosystem(&step.run)? == ecosystem {
            own.push(step.id.as_str());
        }
    }
    Some(own)
}

/// The ecosystem whose installed packages or build output a built-in toolchain extractor reads.
fn ecosystem_of(extractor: &str) -> Option<&'static str> {
    Some(match extractor {
        "typescript-public-api" | "nestjs-di" | "effect-di" => "node",
        "django-schema" => "python",
        "go-public-api" | "go-request-flows" | "go-dependencies" => "go",
        "rust-public-api" | "cargo-dependencies" => "rust",
        "dotnet-public-api" | "dotnet-di" | "efcore-schema" | "nuget-dependencies" => "dotnet",
        "spring-di" | "jpa-schema" => "java",
        "swift-public-api" | "swift-package-dependencies" | "xcode-modules" => "swift",
        "terraform-infrastructure" => "terraform",
        _ => return None,
    })
}

/// The ecosystem a step's program belongs to, by its name; None for any other, a shell included.
fn program_ecosystem(run: &[String]) -> Option<&'static str> {
    let program = run.first()?.rsplit(['/', '\\']).next()?;
    let program = program
        .strip_suffix(".cmd")
        .or_else(|| program.strip_suffix(".exe"))
        .unwrap_or(program);
    Some(match program {
        "npm" | "pnpm" | "yarn" | "bun" | "npx" | "bunx" | "node" | "tsc" | "corepack" => "node",
        "uv" | "pip" | "pip3" | "python" | "python3" | "poetry" | "pdm" | "pipenv" => "python",
        "go" => "go",
        "cargo" | "rustup" => "rust",
        "dotnet" => "dotnet",
        "mvn" | "mvnw" | "gradle" | "gradlew" => "java",
        "swift" | "xcodebuild" => "swift",
        "terraform" | "tofu" => "terraform",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    fn write_environment(root: &std::path::Path, steps: serde_json::Value) {
        let directory = root.join(&crate::project::directories()[0]);
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(
            directory.join(crate::environment::FILE),
            json!({"format": "projections.environment", "version": 0, "prepare": steps}).to_string(),
        )
        .unwrap();
    }

    fn candidates() -> Vec<serde_json::Value> {
        vec![
            json!({"extractor": "typescript-public-api", "requiresTrust": false, "definition": {"inputs": {}}}),
            json!({"extractor": "go-public-api", "requiresTrust": false, "definition": {"inputs": {}}}),
            json!({"extractor": "github-actions-jobs", "requiresTrust": false, "definition": {"inputs": {}}}),
        ]
    }

    #[test]
    fn a_proposal_runs_its_own_ecosystems_prepare_steps_and_needs_trust_for_them() {
        let root = tempfile::tempdir().unwrap();
        // Without prepare steps, nothing changes.
        let mut found = candidates();
        super::scope(root.path(), &mut found);
        assert_eq!(found, candidates());
        // Node steps only: the TypeScript proposal runs them all, so it names none; the Go one runs none.
        write_environment(
            root.path(),
            json!([{"id": "install", "run": ["pnpm", "install"], "key": ["pnpm-lock.yaml"]},
                {"id": "build", "run": ["pnpm", "build"], "key": ["pnpm-lock.yaml"]}]),
        );
        let mut found = candidates();
        super::scope(root.path(), &mut found);
        assert!(found[0]["definition"]["execution"].is_null(), "{}", found[0]);
        assert_eq!(
            (&found[0]["requiresTrust"], &found[0]["prepares"]),
            (&json!(true), &json!(["install", "build"]))
        );
        assert_eq!(found[1]["definition"]["execution"]["prepare"], json!([]));
        assert_eq!((&found[1]["requiresTrust"], found[1].get("prepares")), (&json!(false), None));
        // A files-only built-in runs none either way.
        assert_eq!(found[2], candidates()[2]);
        // A Python step too: each runs its own.
        write_environment(
            root.path(),
            json!([{"id": "install", "run": ["pnpm", "install"], "key": ["pnpm-lock.yaml"]},
                {"id": "sync", "run": ["uv", "sync"], "key": ["uv.lock"]}]),
        );
        let mut found = candidates();
        super::scope(root.path(), &mut found);
        assert_eq!(found[0]["definition"]["execution"]["prepare"], json!(["install"]));
        assert_eq!(found[0]["prepares"], json!(["install"]));
        // A script it can't read may prepare anything: every proposal runs every step.
        write_environment(
            root.path(),
            json!([{"id": "install", "run": ["pnpm", "install"], "key": ["pnpm-lock.yaml"]},
                {"id": "generate", "run": ["sh", "-c", "make generate"], "key": ["Makefile"]}]),
        );
        let mut found = candidates();
        super::scope(root.path(), &mut found);
        assert!(found[1]["definition"]["execution"].is_null(), "{}", found[1]);
        assert_eq!(found[1]["prepares"], json!(["install", "generate"]));
    }
}
