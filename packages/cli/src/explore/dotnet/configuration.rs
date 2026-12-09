//! The configuration an application requires just to build its host, read from its sources, and the placeholder
//! values `dotnet-di` proposes for it (`inputs.appConfiguration`): eShop's WebApp throws unless `IdentityUrl` and
//! `CallBackUrl` are configured, which its Aspire AppHost supplies at run time, so without them it fails on every
//! revision. The host is never started, so placeholders only have to get past the application's own checks.
//!
//! Reads are matched in the code with its comments and literals blanked ([`super::super::efcore::code`]), so a
//! commented-out read or one inside a string is never one, and a read may span lines; each key is the literal at the
//! blanked place in the source.

use std::collections::BTreeMap;
use std::path::Path;

/// A call that reads a configuration key and throws when it is missing, whatever follows it: `GetRequiredValue("Key")`
/// (an extension many applications declare, eShop's included).
const REQUIRED_CALL: &str = "GetRequiredValue";

/// Reads of a configuration key that a `?? throw` right after them makes required: `GetValue<T>("Key")` and
/// `GetConnectionString("Name")`, whose key is under `ConnectionStrings`; an indexer (`configuration["Key"]`) too.
const OPTIONAL_CALLS: [(&str, Option<&str>); 2] = [("GetValue", None), ("GetConnectionString", Some("ConnectionStrings"))];

/// What makes an optional read required: a null-coalescing `throw`.
const COALESCE: &str = "??";
const THROW: &str = "throw";

/// Where a C# statement starts, at the latest.
const STATEMENT_BOUNDARIES: [char; 3] = [';', '{', '}'];

/// Directories of build output, never source.
const BUILD_OUTPUT: [&str; 2] = ["bin", "obj"];

/// The placeholder for a key that names an address (`IdentityUrl`, `CatalogEndpoint`), or is read as a `Uri`: what
/// `new Uri(…)` accepts.
const ADDRESS_PLACEHOLDER: &str = "http://localhost";
/// The placeholder for a connection string: what database providers parse without connecting.
const CONNECTION_PLACEHOLDER: &str = "Host=localhost";
/// The placeholder for any other text.
const TEXT_PLACEHOLDER: &str = "placeholder";
/// Words that mark a key as an address, case-insensitively, at its end.
const ADDRESS_WORDS: [&str; 5] = ["url", "uri", "endpoint", "address", "authority"];

/// The placeholder `GetValue<T>` converts to each type it can read, by the type's name (nullable or not): text
/// `ConfigurationBinder` parses as that type.
const TYPED_PLACEHOLDERS: [(&str, &str); 17] = [
    ("int", "0"),
    ("long", "0"),
    ("short", "0"),
    ("byte", "0"),
    ("uint", "0"),
    ("ulong", "0"),
    ("ushort", "0"),
    ("double", "0"),
    ("float", "0"),
    ("decimal", "0"),
    ("bool", "false"),
    ("TimeSpan", "00:00:01"),
    ("Guid", "00000000-0000-0000-0000-000000000000"),
    ("Uri", ADDRESS_PLACEHOLDER),
    ("DateTime", "2000-01-01"),
    ("DateTimeOffset", "2000-01-01T00:00:00Z"),
    ("string", ""),
];

/// A required key, and the type a `GetValue<T>` reads it as.
#[derive(Debug, PartialEq)]
struct Read {
    key: String,
    r#type: Option<String>,
}

/// The configuration keys the C# sources of `project` (its own: those `project_above` gives it, not a nested
/// project's) require to build the host, each with its placeholder, in key order. Host settings, which
/// `inputs.appConfiguration` refuses, are left out: the extractor supplies those itself.
pub(super) fn required(root: &Path, project: &str, files: &[String]) -> BTreeMap<String, String> {
    let mut keys = BTreeMap::new();
    for file in files.iter().filter(|file| file.ends_with(".cs")) {
        let segments = file.split('/');
        if segments.into_iter().any(|segment| BUILD_OUTPUT.contains(&segment))
            || super::project_above(file, files).map(String::as_str) != Some(project)
        {
            continue;
        }
        let Some(text) = super::read(&crate::project::directory(root).join(file)) else {
            continue;
        };
        for read in reads(&text) {
            if projections_extractor_catalog::dotnet_di_host_setting(&read.key) {
                continue;
            }
            let placeholder = placeholder(&read);
            keys.insert(read.key, placeholder);
        }
    }
    keys
}

/// The keys C# `text` requires: each `GetRequiredValue("Key")`, and each optional read a `?? throw` directly follows.
fn reads(text: &str) -> Vec<Read> {
    let code = super::super::efcore::code(text);
    let mut found = Vec::new();
    for (at, _) in code.match_indices(REQUIRED_CALL) {
        if let Some((key, _)) = call_argument(text, &code, at + REQUIRED_CALL.len()) {
            found.push(Read { key, r#type: None });
        }
    }
    for (at, _) in code.match_indices(COALESCE) {
        if !code[at + COALESCE.len()..].trim_start().starts_with(THROW) {
            continue;
        }
        let start = code[..at].rfind(STATEMENT_BOUNDARIES).map_or(0, |boundary| boundary + 1);
        if let Some(read) = guarded(text, &code, start, at) {
            found.push(read);
        }
    }
    found
}

/// The read whose closing parenthesis or bracket is the last thing before the `??` at `end`, within the statement
/// starting at `start`.
fn guarded(text: &str, code: &str, start: usize, end: usize) -> Option<Read> {
    let before = code[start..end].trim_end();
    let close = start + before.len();
    let mut candidates = Vec::new();
    for (call, section) in OPTIONAL_CALLS {
        for (at, _) in code[start..close].match_indices(call) {
            let after = start + at + call.len();
            let (r#type, open) = type_argument(code, after);
            if let Some((key, end)) = call_argument(text, code, open)
                && end == close
            {
                let key = section.map_or(key.clone(), |section| format!("{section}:{key}"));
                candidates.push((start + at, Read { key, r#type }));
            }
        }
    }
    for (at, _) in code[start..close].match_indices('[') {
        if let Some((key, end)) = literal_argument(text, code, start + at + 1, ']')
            && end == close
        {
            candidates.push((start + at, Read { key, r#type: None }));
        }
    }
    candidates.into_iter().max_by_key(|(at, _)| *at).map(|(_, read)| read)
}

/// A generic call's type argument from `at` (`<int?>`), and the index after it; none when there is none.
fn type_argument(code: &str, at: usize) -> (Option<String>, usize) {
    let rest = &code[at..];
    let trimmed = rest.trim_start();
    let Some(inner) = trimmed.strip_prefix('<') else {
        return (None, at);
    };
    let Some(close) = inner.find('>') else {
        return (None, at);
    };
    let offset = rest.len() - trimmed.len();
    (Some(inner[..close].trim().to_owned()), at + offset + 1 + close + 1)
}

/// A call's only argument from `at` (just after its name): `( "Key" )`, the key and the index after its `)`.
fn call_argument(text: &str, code: &str, at: usize) -> Option<(String, usize)> {
    let rest = &code[at..];
    let open = at + rest.len() - rest.trim_start().len();
    if !code[open..].starts_with('(') {
        return None;
    }
    literal_argument(text, code, open + 1, ')')
}

/// The string literal that is the whole argument from `at` to `close` (`"Key"` then `)` or `]`): its text and the
/// index after `close`. A computed argument (`"Auth:" + name`, `$"{x}Url"`) is none.
fn literal_argument(text: &str, code: &str, at: usize, close: char) -> Option<(String, usize)> {
    // A literal is blanked in the code, so its quote is found in the source, past the same whitespace.
    let rest = &text[at..];
    let quote = at + rest.len() - rest.trim_start().len();
    if !text[quote..].starts_with('"') {
        return None;
    }
    let length = text[quote + 1..].find('"')?;
    let value = &text[quote + 1..quote + 1 + length];
    let after = quote + 1 + length + 1;
    let tail = &code[after..];
    let end = after + tail.len() - tail.trim_start().len();
    let plain = !value.is_empty() && !value.contains(['\\', '{', '\n']);
    (plain && code[end..].starts_with(close)).then(|| (value.to_owned(), end + close.len_utf8()))
}

/// The placeholder for a read: one its `GetValue<T>` type parses, else an address, a connection string or text.
fn placeholder(read: &Read) -> String {
    let typed = read
        .r#type
        .as_deref()
        .map(|name| name.trim_end_matches('?').rsplit('.').next().unwrap_or(name));
    if let Some((_, value)) = typed.and_then(|name| TYPED_PLACEHOLDERS.iter().find(|(type_name, _)| *type_name == name))
        && !value.is_empty()
    {
        return (*value).to_owned();
    }
    let name = read.key.rsplit(':').next().unwrap_or(&read.key).to_ascii_lowercase();
    if read.key.starts_with("ConnectionStrings:") {
        CONNECTION_PLACEHOLDER.to_owned()
    } else if ADDRESS_WORDS.iter().any(|word| name.ends_with(word)) {
        ADDRESS_PLACEHOLDER.to_owned()
    } else {
        TEXT_PLACEHOLDER.to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys(text: &str) -> Vec<(String, String)> {
        reads(text).iter().map(|read| (read.key.clone(), placeholder(read))).collect()
    }

    #[test]
    fn required_reads_are_found_and_optional_ones_left_alone() {
        let found = keys(
            r#"var identityUrl = configuration.GetRequiredValue("IdentityUrl");
var callBackUrl = configuration.GetRequiredValue(
    "CallBackUrl"); // and more
var catalog = builder.Configuration.GetConnectionString("Catalog") ?? throw new InvalidOperationException();
var region = builder.Configuration["Azure:Region"]
    ?? throw new InvalidOperationException("Region");
var retries = config.GetValue<int?>("Retries") ?? throw new InvalidOperationException();
var timeout = config.GetValue<TimeSpan>("Timeout") ?? throw new InvalidOperationException();
var optional = builder.Configuration["Feature"];
var fallback = builder.Configuration["Theme"] ?? "light";
var wrapped = Parse(builder.Configuration["Wrapped"]) ?? throw new InvalidOperationException();
// var commented = configuration.GetRequiredValue("Commented");
/* configuration.GetRequiredValue("urls"); */
var text = "configuration.GetRequiredValue(\"InString\")";
var computed = configuration.GetRequiredValue($"{prefix}Url");
var joined = configuration.GetRequiredValue("Auth:" + "IdentityUrl");
"#,
        );
        assert_eq!(
            found,
            [
                ("IdentityUrl".into(), "http://localhost".into()),
                ("CallBackUrl".into(), "http://localhost".into()),
                ("ConnectionStrings:Catalog".into(), "Host=localhost".into()),
                ("Azure:Region".into(), "placeholder".into()),
                ("Retries".into(), "0".into()),
                ("Timeout".into(), "00:00:01".into()),
            ]
        );
    }

    #[test]
    fn placeholders_say_what_the_key_is() {
        let text = |key: &str| {
            placeholder(&Read {
                key: key.into(),
                r#type: None,
            })
        };
        assert_eq!(text("Services:Catalog:Endpoint"), "http://localhost");
        assert_eq!(text("ConnectionStrings:Catalog"), "Host=localhost");
        assert_eq!(text("Azure:Region"), "placeholder");
        assert_eq!(
            placeholder(&Read {
                key: "Enabled".into(),
                r#type: Some("bool".into())
            }),
            "false"
        );
        assert_eq!(
            placeholder(&Read {
                key: "Name".into(),
                r#type: Some("string".into())
            }),
            "placeholder"
        );
    }
}
