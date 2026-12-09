//! The configuration an application requires just to build its host, read from its sources, and the placeholder
//! values `dotnet-di` proposes for it (`inputs.appConfiguration`): eShop's WebApp throws unless `IdentityUrl` and
//! `CallBackUrl` are configured, which its Aspire AppHost supplies at run time, so without them it fails on every
//! revision. The host is never started, so placeholders only have to get past the application's own checks.

use std::collections::BTreeMap;
use std::path::Path;

/// Calls that read a configuration key and throw when it is missing, whatever follows them: `GetRequiredValue("Key")`
/// (an extension many applications declare, eShop's included).
const REQUIRED_CALLS: [&str; 1] = ["GetRequiredValue("];

/// Reads of a configuration key that a `?? throw` after them makes required: an indexer, `GetValue<T>("Key")`, and
/// `GetConnectionString("Name")`, whose key is under `ConnectionStrings`.
const OPTIONAL_READS: [(&str, Option<&str>); 3] = [
    ("[\"", None),
    ("GetValue<", None),
    ("GetConnectionString(", Some("ConnectionStrings")),
];

/// What makes an optional read required.
const THROW_WHEN_MISSING: &str = "?? throw";

/// Directories of build output, never source.
const BUILD_OUTPUT: [&str; 2] = ["bin", "obj"];

/// The placeholder for a key that names an address (`IdentityUrl`, `CatalogEndpoint`): what a `new Uri(…)` accepts.
const ADDRESS_PLACEHOLDER: &str = "http://localhost";
/// The placeholder for a connection string: what database providers parse without connecting.
const CONNECTION_PLACEHOLDER: &str = "Host=localhost";
/// The placeholder for any other key.
const TEXT_PLACEHOLDER: &str = "placeholder";
/// Words that mark a key as an address, case-insensitively, at its end.
const ADDRESS_WORDS: [&str; 5] = ["url", "uri", "endpoint", "address", "authority"];

/// The configuration keys the C# sources under `project_directory` (repository-relative; `""` for the root) require
/// to build the host, each with its placeholder, in key order.
pub(super) fn required(root: &Path, project_directory: &str, files: &[String]) -> BTreeMap<String, String> {
    let prefix = if project_directory.is_empty() {
        String::new()
    } else {
        format!("{project_directory}/")
    };
    let mut keys = BTreeMap::new();
    for file in files.iter().filter(|file| file.ends_with(".cs") && file.starts_with(&prefix)) {
        let inner = &file[prefix.len()..];
        if inner.split('/').any(|segment| BUILD_OUTPUT.contains(&segment)) {
            continue;
        }
        let Some(text) = super::read(&crate::project::directory(root).join(file)) else {
            continue;
        };
        for key in keys_in(&text) {
            let placeholder = placeholder(&key);
            keys.insert(key, placeholder.to_owned());
        }
    }
    keys
}

/// The keys `text` requires: each required call's, and each optional read's that a `?? throw` follows on its line.
fn keys_in(text: &str) -> Vec<String> {
    let mut keys = Vec::new();
    for line in text.lines() {
        let code = line.split("//").next().unwrap_or(line);
        for call in REQUIRED_CALLS {
            keys.extend(code.match_indices(call).filter_map(|(at, _)| literal(&code[at + call.len()..])));
        }
        let Some(throw) = code.find(THROW_WHEN_MISSING) else {
            continue;
        };
        let before = &code[..throw];
        // The read nearest the `?? throw` is the one it guards.
        let read = OPTIONAL_READS
            .iter()
            .filter_map(|(read, section)| before.rfind(read).map(|at| (at, *read, *section)))
            .max_by_key(|(at, ..)| *at);
        if let Some((at, read, section)) = read {
            let rest = &before[at + read.len()..];
            // `GetValue<T>(` names its key after the type argument; the indexer and others at once.
            let rest = if read == "GetValue<" {
                rest.split_once('(').map_or("", |(_, after)| after)
            } else {
                rest
            };
            let rest = if read == "[\"" { &before[at + 1..] } else { rest };
            if let Some(key) = literal(rest) {
                keys.push(section.map_or(key.clone(), |section| format!("{section}:{key}")));
            }
        }
    }
    keys
}

/// The C# string literal `text` starts with (after spaces): a plain `"…"` without escapes or interpolation.
fn literal(text: &str) -> Option<String> {
    let rest = text.trim_start().strip_prefix('"')?;
    let end = rest.find('"')?;
    let value = &rest[..end];
    (!value.is_empty() && !value.contains('\\') && !value.contains('{')).then(|| value.to_owned())
}

/// The placeholder for `key`: an address, a connection string, or text.
fn placeholder(key: &str) -> &'static str {
    let name = key.rsplit(':').next().unwrap_or(key).to_ascii_lowercase();
    if key.starts_with("ConnectionStrings:") {
        CONNECTION_PLACEHOLDER
    } else if ADDRESS_WORDS.iter().any(|word| name.ends_with(word)) {
        ADDRESS_PLACEHOLDER
    } else {
        TEXT_PLACEHOLDER
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn required_reads_are_found_and_optional_ones_left_alone() {
        let keys = keys_in(
            r#"var identityUrl = configuration.GetRequiredValue("IdentityUrl");
var callBackUrl = configuration.GetRequiredValue("CallBackUrl"); // and more
var catalog = builder.Configuration.GetConnectionString("Catalog") ?? throw new InvalidOperationException();
var region = builder.Configuration["Azure:Region"] ?? throw new InvalidOperationException("Region");
var retries = config.GetValue<int?>("Retries") ?? throw new InvalidOperationException();
var optional = builder.Configuration["Feature"];
var fallback = builder.Configuration["Theme"] ?? "light";
// var commented = configuration.GetRequiredValue("Commented");
var computed = configuration.GetRequiredValue($"{prefix}Url");
"#,
        );
        assert_eq!(
            keys,
            ["IdentityUrl", "CallBackUrl", "ConnectionStrings:Catalog", "Azure:Region", "Retries"]
        );
    }

    #[test]
    fn placeholders_say_what_the_key_is() {
        assert_eq!(placeholder("IdentityUrl"), "http://localhost");
        assert_eq!(placeholder("Services:Catalog:Endpoint"), "http://localhost");
        assert_eq!(placeholder("ConnectionStrings:Catalog"), "Host=localhost");
        assert_eq!(placeholder("Azure:Region"), "placeholder");
    }
}
