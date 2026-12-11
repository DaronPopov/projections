//! Runner failures as diagnostics, and protocol prose helpers.

use serde_json::{Value, json};

use super::Runner;
use super::extract::MAX_TIMEOUT_MS;

/// Running an extractor that executes repository code requires explicit trust,
/// on the revisions the command extracts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrustRequired {
    /// One revision, as `show` extracts.
    One,
    /// Before and after, as `compare` extracts.
    Both,
    /// Each of the revisions a command reads with one definition, as a sweep does.
    Each,
}

impl std::fmt::Display for TrustRequired {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let revisions = match self {
            Self::One => "the selected revision",
            Self::Both => "both selected revisions",
            Self::Each => "each revision it reads",
        };
        write!(
            formatter,
            "Explicit --trust is required to run this projection's extractor on {revisions}"
        )
    }
}

impl std::error::Error for TrustRequired {}

/// The working tree changed while it was being captured: something else wrote
/// to it, so what was read may be neither version. Running again reads it whole.
#[derive(Debug)]
pub struct WorkingTreeChanged(pub String);

impl std::fmt::Display for WorkingTreeChanged {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl std::error::Error for WorkingTreeChanged {}

/// A process that could not start at all, such as an extractor command that
/// doesn't exist where it runs, as opposed to one that ran and failed.
#[derive(Debug)]
pub struct StartFailure {
    pub program: String,
    pub error: std::io::Error,
}

impl std::fmt::Display for StartFailure {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "Could not start {}", self.program)
    }
}

impl std::error::Error for StartFailure {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        Some(&self.error)
    }
}

/// The machine-readable code for a runner failure.
pub fn diagnostic_code(error: &anyhow::Error) -> &'static str {
    if error.chain().any(|cause| cause.is::<TrustRequired>()) {
        "TRUST_REQUIRED"
    } else if error.chain().any(|cause| cause.is::<super::InvalidDefinition>()) {
        "INVALID_DEFINITION"
    } else if error
        .chain()
        .any(|cause| cause.is::<super::build_outputs::BuildOutputsUnavailable>())
    {
        "BUILD_OUTPUTS_UNAVAILABLE"
    } else {
        "RUNNER_ERROR"
    }
}

pub fn diagnostic(error: &anyhow::Error) -> Value {
    json!({"severity":"error","code":diagnostic_code(error),"path":"","message":diagnostic_message(error)})
}

/// What a failure says, once: for a process that failed, why ([`super::reasons::process_reason`]) rather than the process's own path
/// and its whole stderr, which the raw output keeps; then what the runner knows about the run that the extractor
/// doesn't ([`super::reasons::Circumstance`]).
fn diagnostic_message(error: &anyhow::Error) -> String {
    use super::reasons::{Circumstance, process_reason, with_circumstances};
    let mut parts = vec![];
    // Context reaches the chain as its text only.
    let circumstance = error.downcast_ref::<Circumstance>().map(ToString::to_string);
    for cause in error.chain() {
        if circumstance.as_ref().is_some_and(|text| *text == cause.to_string()) {
            continue;
        }
        if let Some(failure) = cause.downcast_ref::<super::ProcessFailure>()
            && !failure.is_git()
        {
            parts.push(process_reason(failure).chars().take(1000).collect());
            return with_circumstances(error, parts.join(": "));
        }
        parts.push(cause.to_string());
    }
    with_circumstances(error, format!("{error:#}"))
}

/// `text` as an inline code span of protocol prose: notices mark their
/// identifiers, paths and flags (see the contracts' text with inline code).
pub fn code(text: &str) -> String {
    let mut span = String::from("`");
    for character in text.chars() {
        if matches!(character, '`' | '\\') {
            span.push('\\');
        }
        span.push(character);
    }
    span.push('`');
    span
}

impl Runner {
    /// An extractor that ran past its timeout says which setting gives it longer. A proposed definition `explore`
    /// is trying has no file to set it in until it is adopted, so its advice starts there. In a partial clone,
    /// fetching the files it read counted against its time, so what fetches them at once comes first.
    pub(super) fn timeout_advice(&self, definition: &Value, error: anyhow::Error) -> anyhow::Error {
        match error.downcast::<super::ProcessFailure>() {
            Ok(mut failure) if failure.timed_out => {
                let id = definition["id"].as_str().unwrap_or_default();
                let proposed = self.trials.iter().any(|trial| trial["id"] == definition["id"]);
                let timeout = super::timeout_ms(definition);
                let limits = format!("(now {timeout}, at most {MAX_TIMEOUT_MS}), or read less with execution.scope");
                let longer = if proposed {
                    format!(
                        "{id} is a proposed definition: adopt it (projections adopt {id}), then give it longer with execution.timeoutMs in the definition that writes {limits}"
                    )
                } else {
                    format!("give it longer with the definition's execution.timeoutMs {limits}")
                };
                failure.message.push_str(&match self.partial_timeout_advice() {
                    Some(partial) => format!(". {partial}. If it still runs out of time after that, {longer}"),
                    None if proposed => format!(". {longer}"),
                    None => format!(". Give it longer with the definition's execution.timeoutMs {limits}"),
                });
                failure.into()
            }
            Ok(failure) => failure.into(),
            Err(error) => error,
        }
    }

    /// What a Git timeout says: the command and, in a partial clone, why it
    /// may be slow (Git fetches each missing object from the remote as it reads it).
    pub(super) fn git_timeout(&self, args: &[&str], timeout_ms: u64) -> String {
        let command: String = format!("git {}", args.join(" ")).chars().take(120).collect();
        let mut message = format!("`{command}` timed out after {timeout_ms} ms");
        // The probes that find the clone's shape aren't followed by finding it again.
        if args.first() == Some(&"config") || args == super::partial::SHALLOW_PROBE {
            return message;
        }
        if let Some(partial) = self.clone_shape().partial {
            message.push_str(&format!(". {}", partial.advice()));
        }
        message
    }
}

#[cfg(test)]
mod tests {
    use super::Runner;
    use serde_json::json;

    #[test]
    fn a_proposed_definition_that_times_out_says_to_adopt_it_first() {
        let root = tempfile::tempdir().unwrap();
        let definition =
            json!({"id": "typescript-public-api-sdk", "title": "SDK", "extractor": "typescript-public-api", "renderer": "api"});
        let timed_out = || {
            anyhow::Error::from(super::super::ProcessFailure {
                program: "projections".into(),
                message: "projections timed out after 30000 ms".into(),
                stdout: Vec::new(),
                stderr: Vec::new(),
                timed_out: true,
                overflow: None,
            })
        };
        let authored = Runner::new(root.path().into(), false);
        let message = format!("{:#}", authored.timeout_advice(&definition, timed_out()));
        assert!(
            message.ends_with(
                "Give it longer with the definition's execution.timeoutMs (now 180000, at most 3600000), or read less with execution.scope"
            ),
            "{message}"
        );
        let mut longer = definition.clone();
        longer["execution"] = json!({"timeoutMs": 900_000});
        let message = format!("{:#}", authored.timeout_advice(&longer, timed_out()));
        assert!(message.contains("execution.timeoutMs (now 900000, at most 3600000)"), "{message}");
        let trying = Runner::new(root.path().into(), false)
            .with_trials(vec![definition.clone()])
            .unwrap();
        let message = format!("{:#}", trying.timeout_advice(&definition, timed_out()));
        assert!(
            message.contains("typescript-public-api-sdk is a proposed definition: adopt it (projections adopt typescript-public-api-sdk), then give it longer"),
            "{message}"
        );
    }

    #[test]
    fn a_git_timeout_names_the_command_and_says_when_the_clone_is_partial() {
        let root = tempfile::tempdir().unwrap();
        let runner = Runner::new(root.path().into(), false);
        runner.git(root.path(), &["init", "--quiet", "--template="], None, 1024).unwrap();
        let message = runner.git_timeout(&["cat-file", "--batch"], 30_000);
        assert_eq!(message, "`git cat-file --batch` timed out after 30000 ms");
        runner
            .git(
                root.path(),
                &["config", "remote.origin.partialclonefilter", "blob:none"],
                None,
                1024,
            )
            .unwrap();
        // The clone's shape is found once per run, so a new run finds it partial.
        let runner = Runner::new(root.path().into(), false);
        let message = runner.git_timeout(&["cat-file", "--batch"], 30_000);
        assert!(
            message.starts_with(
                "`git cat-file --batch` timed out after 30000 ms. This is a partial clone (remote.origin.partialclonefilter=blob:none)"
            ),
            "{message}"
        );
        assert!(message.contains("`git backfill`"), "{message}");
        assert!(message.contains("`git fetch --refetch --no-filter origin`"), "{message}");
        // The probes that find the clone's shape say only that they timed out.
        let message = runner.git_timeout(&["config", "--get-regexp", "x"], 30_000);
        assert_eq!(message, "`git config --get-regexp x` timed out after 30000 ms");
        let message = runner.git_timeout(&super::super::partial::SHALLOW_PROBE, 30_000);
        assert_eq!(message, "`git rev-parse --is-shallow-repository` timed out after 30000 ms");
    }
}
