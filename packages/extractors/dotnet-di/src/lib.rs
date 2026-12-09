//! Executed .NET service registrations and the constructor graph they compose,
//! read from the application's host or an explicit factory.
//!
//! Shares the .NET helper in `../dotnet-support`.

use anyhow::Result;
use projections_extractor_dotnet_support::Contract;
use projections_extractor_sdk::{Context, Descriptor, Trust};
use serde_json::{Value, json};

pub const ID: &str = "dotnet-di";

const CONTRACT: Contract = Contract {
    id: ID,
    schema: "architecture/v0",
    composition: true,
    validate,
};

pub fn descriptor() -> Descriptor {
    Descriptor {
        id: ID,
        title: ".NET dependency injection",
        description: "Executed .NET service registrations and the constructor graph they compose",
        schema: "architecture/v0",
        renderer: "dependency-injection",
        trust: Trust::WhenExecutingTools,
        access: projections_extractor_sdk::Access::Checkout,
        determinism: projections_extractor_sdk::Determinism::Environmental,
        inputs: json!({
            "project": "Application project path",
            "assembly": "Application assembly; default the project's build output",
            "factoryType": "Optional factory type full name; default the application's host",
            "factoryMethod": "Optional static factory method",
            "environment": "Context environment; default Development",
            "appConfiguration": "Object of placeholder configuration values (key to string) the application requires to build its host, which is never started; the lowest-priority configuration source, so the application's own settings win",
            "dotnet": "The dotnet executable path, not a shell command; default dotnet on PATH",
            "snapshot": "Pre-exported DI state",
        }),
        template_inputs: Some(json!({"project":"src/App/App.csproj"})),
        template_execution: Some(json!({"environment": ["HOME", "USERPROFILE", "DOTNET_ROOT", "NUGET_PACKAGES"]})),
        detects: &["**/Program.cs", "**/Startup.cs"],
    }
}

pub fn requires_trust(inputs: &Value) -> bool {
    projections_extractor_dotnet_support::requires_trust(inputs)
}

/// The files whose changes may change what it shows, given `inputs`: its default relevance hints, globs relative to the
/// project ([`projections_extractor_sdk::relevance`]). Soft: they never limit what it reads.
pub fn relevance(inputs: &Value) -> Vec<String> {
    use projections_extractor_sdk::relevance::*;

    let snapshot = named(inputs, &["snapshot"]);
    if !snapshot.is_empty() {
        return snapshot;
    }
    // Without a project to build, it reads the assembly the inputs name.
    if inputs.get("project").is_none() {
        let assembly = named(inputs, &["assembly"]);
        if !assembly.is_empty() {
            return assembly;
        }
    }
    let directory = path(inputs, "project").map_or_else(|| ".".to_owned(), |project| parent(&project));
    let mut hints = under(&directory, &["**/*.cs", "**/*.csproj", "**/appsettings*.json"]);
    hints.extend(under(".", &["**/Directory.Build.props", "**/Directory.Packages.props"]));
    hints
}

/// The vocabulary every extraction declares, defined in `docs/models/dependency-injection-model.md`.
pub const VOCABULARY: &str = "dependency-injection/v0";

pub fn collect(cx: &Context) -> Result<Value> {
    let mut extraction = extract(cx)?;
    extraction["vocabularies"] = json!([VOCABULARY]);
    Ok(extraction)
}

fn extract(cx: &Context) -> Result<Value> {
    if let Some(configuration) = cx.definition()["inputs"].get(APP_CONFIGURATION) {
        app_configuration(configuration)?;
    }
    projections_extractor_dotnet_support::collect(cx, &CONTRACT)
}

/// The input of placeholder configuration values.
const APP_CONFIGURATION: &str = "appConfiguration";

/// Host settings a configuration key of the same name would change (case-insensitively), which a placeholder for
/// the application's configuration must not: the host reads its own configuration from where the placeholders go.
const HOST_SETTINGS: [&str; 15] = [
    "applicationName",
    "captureStartupErrors",
    "contentRoot",
    "detailedErrors",
    "environment",
    "hostingStartupAssemblies",
    "hostingStartupExcludeAssemblies",
    "http_ports",
    "https_ports",
    "preventHostingStartup",
    "shutdownTimeoutSeconds",
    "startupAssembly",
    "suppressStatusMessages",
    "urls",
    "webroot",
];

/// Whether a configuration key is a host setting ([`HOST_SETTINGS`]), which `inputs.appConfiguration` refuses.
pub fn host_setting(key: &str) -> bool {
    HOST_SETTINGS.iter().any(|setting| setting.eq_ignore_ascii_case(key))
}

/// Checks `inputs.appConfiguration`: an object whose keys are configuration keys (`IdentityUrl`,
/// `ConnectionStrings:Catalog`) other than host settings, each a string.
fn app_configuration(configuration: &Value) -> Result<()> {
    let entries = configuration
        .as_object()
        .ok_or_else(|| anyhow::anyhow!("inputs.{APP_CONFIGURATION} must be an object of configuration keys and string values"))?;
    for (key, value) in entries {
        anyhow::ensure!(
            !key.trim().is_empty() && !key.contains('='),
            "inputs.{APP_CONFIGURATION} has an empty key or one with `=`: {key:?}"
        );
        anyhow::ensure!(
            !host_setting(key),
            "inputs.{APP_CONFIGURATION}.{key} is a host setting, not the application's configuration; use inputs.environment for the environment"
        );
        anyhow::ensure!(value.is_string(), "inputs.{APP_CONFIGURATION}.{key} must be a string");
    }
    Ok(())
}

fn validate(_value: &Value) -> Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_configuration_is_string_values_for_the_applications_own_keys() {
        assert!(app_configuration(&json!({"IdentityUrl": "http://localhost", "ConnectionStrings:Catalog": "Host=localhost"})).is_ok());
        let error = |value: Value| format!("{:#}", app_configuration(&value).unwrap_err());
        assert!(error(json!(["IdentityUrl"])).contains("must be an object"));
        assert!(error(json!({"Retries": 3})).contains("Retries must be a string"));
        assert!(error(json!({"ENVIRONMENT": "Production"})).contains("is a host setting"));
        assert!(error(json!({"": "x"})).contains("empty key"));
    }
}
