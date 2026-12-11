//! Whether an extractor's toolchain can find itself in the environment the
//! extractor gets.

use super::item;
use serde_json::Value;

/// A toolchain's programs, the built-in extractors that run it, and the
/// variables that locate it, its caches or its configuration.
struct Toolchain {
    name: &'static str,
    programs: &'static [&'static str],
    builtins: &'static [&'static str],
    variables: &'static [&'static str],
}

const TOOLCHAINS: [Toolchain; 4] = [
    Toolchain {
        name: "Cargo",
        programs: &["cargo", "rustc", "rustdoc", "rustup"],
        builtins: &["cargo-dependencies", "rust-public-api"],
        variables: &["RUSTUP_HOME", "CARGO_HOME"],
    },
    Toolchain {
        name: "Go",
        programs: &["go"],
        builtins: &["go-public-api", "go-request-flows"],
        // Not GOCACHE: the runner gives every extractor Projections' own build cache.
        variables: &["GOPATH", "GOMODCACHE"],
    },
    Toolchain {
        name: "the JDK",
        programs: &["java", "javac", "mvn", "mvnw", "gradle", "gradlew"],
        builtins: &["spring-di"],
        variables: &["JAVA_HOME", "GRADLE_USER_HOME"],
    },
    Toolchain {
        name: "dotnet",
        programs: &["dotnet"],
        builtins: &["dotnet-di", "dotnet-public-api", "efcore-schema", "nuget-dependencies"],
        variables: &["DOTNET_ROOT", "NUGET_PACKAGES"],
    },
];

/// Whether the extractor's toolchain can find itself in the environment the
/// extractor gets, which holds only the variables the definition grants:
/// a variable set here that locates the toolchain but isn't granted means it
/// works in this shell and fails, or uses other caches, in the extractor.
/// `variable` reads this process's environment.
pub(super) fn environment(definition: &Value, variable: impl Fn(&str) -> Option<String>) -> Option<Value> {
    let program = match &definition["extractor"] {
        Value::String(builtin) => Some(builtin.as_str()),
        extractor => extractor["command"][0].as_str().map(|program| {
            let name = program.rsplit(['/', '\\']).next().unwrap_or(program);
            name.split_once('.').map_or(name, |(stem, _)| stem)
        }),
    }?;
    let toolchain = TOOLCHAINS
        .iter()
        .find(|toolchain| toolchain.builtins.contains(&program) || toolchain.programs.contains(&program))?;
    let granted: Vec<&str> = definition["execution"]["environment"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let missing: Vec<&str> = toolchain
        .variables
        .iter()
        .copied()
        .filter(|name| !granted.contains(name) && variable(name).is_some())
        .collect();
    (!missing.is_empty()).then(|| {
        let (names, verb, them) = match missing.as_slice() {
            [name] => ((*name).to_owned(), "is", "it"),
            [rest @ .., last] => (format!("{} and {last}", rest.join(", ")), "are", "them"),
            [] => unreachable!(),
        };
        item(
            "warn",
            "Extractor environment",
            format!(
                "{names} {verb} set here, but the extractor receives only the variables its definition grants, so {} may not find its toolchain or caches there: add {them} to execution.environment",
                toolchain.name
            ),
        )
    })
}

/// The extractor's view of `variable`: only what the definition grants, except the home directory,
/// which rustup finds from the account when the variable isn't there.
pub(crate) fn granted<'a>(definition: &'a Value, variable: impl Fn(&str) -> Option<String> + 'a) -> impl Fn(&str) -> Option<String> + 'a {
    move |name| {
        let grants = definition["execution"]["environment"].as_array();
        (["HOME", "USERPROFILE"].contains(&name) || grants.is_some_and(|grants| grants.iter().any(|grant| grant == name)))
            .then(|| variable(name))
            .flatten()
    }
}

/// The toolchain a project's `rust-toolchain.toml` (or legacy `rust-toolchain`) file pins, if any: the nearest one in
/// the project's directory or above it, as rustup finds it.
pub(crate) fn pinned_toolchain(project: &std::path::Path) -> Option<String> {
    let text = project.ancestors().find_map(|directory| {
        ["rust-toolchain", "rust-toolchain.toml"]
            .iter()
            .find_map(|name| std::fs::read_to_string(directory.join(name)).ok())
    })?;
    let channel = text.lines().find_map(|line| {
        let (key, value) = line.split_once('=')?;
        if key.trim() != "channel" {
            return None;
        }
        // A quoted string, then perhaps a comment: `channel = "1.90.0" # as CI`.
        let value = value.trim();
        let quote = value.chars().next().filter(|first| ['"', '\''].contains(first))?;
        value[1..].split(quote).next().map(str::to_owned)
    });
    // A legacy file may hold only the channel's name.
    channel
        .or_else(|| (!text.contains('=') && !text.contains('[')).then(|| text.trim().to_owned()))
        .filter(|channel| !channel.is_empty())
}

/// Whether the rustup toolchain a Cargo built-in runs is installed in the rustup home
/// `variable` locates (`RUSTUP_HOME`, else `.rustup` in the home directory), read from its
/// toolchains directory: extractions never install one. The toolchain is `rust-public-api`'s
/// `inputs.toolchain`, else `RUSTUP_TOOLCHAIN`, else the one the project `pinned`. `variable`
/// reads the extractor's environment. Nothing to say without a rustup
/// home, or without a toolchain named.
pub(crate) fn rustup_toolchain(definition: &Value, pinned: Option<String>, variable: impl Fn(&str) -> Option<String>) -> Option<Value> {
    if !["rust-public-api", "cargo-dependencies"].contains(&definition["extractor"].as_str().unwrap_or_default()) {
        return None;
    }
    // Reading an exported file runs no Cargo.
    if ["rustdocJson", "metadataPath"]
        .iter()
        .any(|input| definition["inputs"].get(input).is_some())
    {
        return None;
    }
    // rustup's own order: the extractor's override, then RUSTUP_TOOLCHAIN, then the project's pin.
    let (toolchain, named) = match (definition["inputs"]["toolchain"].as_str(), variable("RUSTUP_TOOLCHAIN")) {
        (Some(toolchain), _) => (toolchain.to_owned(), "inputs.toolchain"),
        (None, Some(toolchain)) => (toolchain, "RUSTUP_TOOLCHAIN"),
        (None, None) => (pinned?, "the project's rust-toolchain.toml"),
    };
    let toolchain = toolchain.as_str();
    // A rustup home set explicitly is where the toolchain must be; the default one, only if rustup is there at all.
    let home = match variable("RUSTUP_HOME") {
        Some(home) => std::path::PathBuf::from(home),
        None => {
            let home = std::path::Path::new(&variable(if cfg!(windows) { "USERPROFILE" } else { "HOME" })?).join(".rustup");
            if !home.is_dir() {
                return None;
            }
            home
        }
    };
    let installed: Vec<String> = std::fs::read_dir(home.join("toolchains"))
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .collect();
    // `nightly` is installed as `nightly-<host>`; `nightly-2026-09-17-<host>` is another toolchain.
    let found = installed.iter().any(|name| {
        name == toolchain
            || name
                .strip_prefix(toolchain)
                .and_then(|rest| rest.strip_prefix('-'))
                .is_some_and(|host| !host.starts_with(|first: char| first.is_ascii_digit()))
    });
    (!found).then(|| {
        item(
            "fail",
            "Rust toolchain",
            format!(
                "{named} names {toolchain}, which rustup in {} doesn't have, and extractions never install it: run rustup toolchain install {toolchain}",
                home.display()
            ),
        )
    })
}

#[cfg(test)]
mod tests {
    use super::{TOOLCHAINS, environment as toolchain_environment};
    use serde_json::json;

    fn rustup(name: &str) -> Option<String> {
        ["RUSTUP_HOME", "CARGO_HOME", "HOME"]
            .contains(&name)
            .then(|| format!("/opt/{name}"))
    }

    #[test]
    fn a_toolchain_located_by_a_variable_the_extractor_lacks_is_reported() {
        let ungranted = json!({"id": "deps", "extractor": "cargo-dependencies"});
        let found = toolchain_environment(&ungranted, rustup).unwrap();
        assert_eq!(found["status"], "warn");
        assert!(
            found["message"]
                .as_str()
                .unwrap()
                .starts_with("RUSTUP_HOME and CARGO_HOME are set here"),
            "{found}"
        );
        let custom = json!({"id": "x", "extractor": {"command": ["/usr/bin/cargo", "run"]}, "execution": {"environment": ["CARGO_HOME"]}});
        let found = toolchain_environment(&custom, rustup).unwrap();
        assert!(found["message"].as_str().unwrap().starts_with("RUSTUP_HOME is set here"), "{found}");

        // Named mid-sentence: "so the JDK may not find".
        let java = json!({"id": "x", "extractor": {"command": ["java", "-jar", "x.jar"]}});
        let found = toolchain_environment(&java, |name| (name == "JAVA_HOME").then(|| "/opt/jdk".to_owned())).unwrap();
        assert!(found["message"].as_str().unwrap().contains(", so the JDK may not find"), "{found}");

        let granted = json!({"extractor": "rust-public-api", "execution": {"environment": ["RUSTUP_HOME", "CARGO_HOME"]}});
        assert_eq!(toolchain_environment(&granted, rustup), None);
        // Unset variables, and programs of no known toolchain, need nothing.
        assert_eq!(toolchain_environment(&ungranted, |_| None), None);
        assert_eq!(
            toolchain_environment(&json!({"extractor": {"command": ["node", "x.mjs"]}}), rustup),
            None
        );
    }

    #[test]
    fn go_needs_no_build_cache_granted() {
        // The runner gives every extractor Projections' own build cache, so neither a home directory nor GOCACHE
        // need be granted for it, and a GOCACHE set here but not granted is no loss.
        let go = json!({"extractor": {"command": ["go", "run", "extract.go"]}});
        assert_eq!(toolchain_environment(&go, |_| None), None);
        assert_eq!(
            toolchain_environment(&go, |name| (name == "GOCACHE").then(|| "/home/me/.cache/go-build".to_owned())),
            None
        );
        let modules = toolchain_environment(&go, |name| (name == "GOMODCACHE").then(|| "/home/me/go/pkg/mod".to_owned())).unwrap();
        assert!(
            modules["message"].as_str().unwrap().starts_with("GOMODCACHE is set here"),
            "{modules}"
        );
    }

    #[test]
    fn the_definitions_adopt_writes_grant_what_their_toolchain_needs() {
        let catalog = crate::extractors::catalog();
        for builtin in TOOLCHAINS.iter().flat_map(|toolchain| toolchain.builtins) {
            let descriptor = catalog["extractors"]
                .as_array()
                .unwrap()
                .iter()
                .find(|descriptor| descriptor["id"] == *builtin)
                .unwrap();
            let mut definition = descriptor["template"].clone();
            definition["extractor"] = json!(builtin);
            assert_eq!(toolchain_environment(&definition, |_| Some("/set".into())), None, "{builtin}");
        }
    }

    #[test]
    fn a_rustup_toolchain_the_definition_names_must_be_installed() {
        let home = tempfile::tempdir().unwrap();
        for name in ["nightly-2026-09-17-x86_64-unknown-linux-gnu", "stable-x86_64-unknown-linux-gnu"] {
            std::fs::create_dir_all(home.path().join("toolchains").join(name)).unwrap();
        }
        let rustup = |name: &str| (name == "RUSTUP_HOME").then(|| home.path().to_string_lossy().into_owned());
        let named = |toolchain: &str| json!({"extractor": "rust-public-api", "inputs": {"toolchain": toolchain}});
        assert_eq!(super::rustup_toolchain(&named("nightly-2026-09-17"), None, rustup), None);
        assert_eq!(super::rustup_toolchain(&named("stable"), None, rustup), None);
        // A dated nightly isn't `nightly`.
        let missing = super::rustup_toolchain(&named("nightly"), None, rustup).unwrap();
        assert_eq!(missing["status"], "fail");
        assert!(
            missing["message"].as_str().unwrap().contains("rustup toolchain install nightly"),
            "{missing}"
        );
        // Without rustup, or a toolchain named, there is nothing to say.
        assert_eq!(super::rustup_toolchain(&named("nightly"), None, |_| None), None);
        assert_eq!(
            super::rustup_toolchain(&json!({"extractor": "rust-public-api"}), None, rustup),
            None
        );
    }

    #[test]
    fn a_toolchain_the_project_pins_must_be_installed() {
        let home = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(home.path().join("toolchains/1.90.0-x86_64-unknown-linux-gnu")).unwrap();
        let rustup = |name: &str| (name == "RUSTUP_HOME").then(|| home.path().to_string_lossy().into_owned());
        let project = tempfile::tempdir().unwrap();
        std::fs::write(project.path().join("rust-toolchain.toml"), "[toolchain]\nchannel = \"1.91.0\"\n").unwrap();
        let pinned = super::pinned_toolchain(project.path());
        assert_eq!(pinned.as_deref(), Some("1.91.0"));
        let deps = json!({"extractor": "cargo-dependencies"});
        let missing = super::rustup_toolchain(&deps, pinned, rustup).unwrap();
        assert!(
            missing["message"]
                .as_str()
                .unwrap()
                .starts_with("the project's rust-toolchain.toml names 1.91.0"),
            "{missing}"
        );
        assert_eq!(super::rustup_toolchain(&deps, Some("1.90.0".into()), rustup), None);
        // A comment after the pin is no part of it, and an exported file needs no toolchain.
        std::fs::write(
            project.path().join("rust-toolchain.toml"),
            "[toolchain]\nchannel = \"1.90.0\" # as CI\n",
        )
        .unwrap();
        assert_eq!(super::pinned_toolchain(project.path()).as_deref(), Some("1.90.0"));
        let exported = json!({"extractor": "cargo-dependencies", "inputs": {"metadataPath": "metadata.json"}});
        assert_eq!(super::rustup_toolchain(&exported, Some("1.91.0".into()), rustup), None);
        // A rustup home set but empty has no toolchain.
        let empty = tempfile::tempdir().unwrap();
        let unset = |name: &str| (name == "RUSTUP_HOME").then(|| empty.path().to_string_lossy().into_owned());
        assert!(super::rustup_toolchain(&deps, Some("1.90.0".into()), unset).is_some());
        std::fs::remove_file(project.path().join("rust-toolchain.toml")).unwrap();
        // A pin above the project is the project's, unless one nearer replaces it.
        let nested = project.path().join("crates/service");
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::write(project.path().join("rust-toolchain.toml"), "[toolchain]\nchannel = \"1.89.0\"\n").unwrap();
        assert_eq!(super::pinned_toolchain(&nested).as_deref(), Some("1.89.0"));
        std::fs::write(nested.join("rust-toolchain.toml"), "[toolchain]\nchannel = \"1.88.0\"\n").unwrap();
        assert_eq!(super::pinned_toolchain(&nested).as_deref(), Some("1.88.0"));
        std::fs::remove_file(project.path().join("rust-toolchain.toml")).unwrap();
        // A legacy file holds only the channel.
        std::fs::write(project.path().join("rust-toolchain"), "1.90.0\n").unwrap();
        assert_eq!(super::pinned_toolchain(project.path()).as_deref(), Some("1.90.0"));
    }

    #[test]
    fn the_rustup_check_reads_the_toolchain_and_home_the_extractor_gets() {
        let home = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(home.path().join(".rustup/toolchains/1.91.0-x86_64-unknown-linux-gnu")).unwrap();
        let custom = tempfile::tempdir().unwrap();
        let shell = |name: &str| match name {
            "HOME" | "USERPROFILE" => Some(home.path().to_string_lossy().into_owned()),
            "RUSTUP_HOME" => Some(custom.path().to_string_lossy().into_owned()),
            "RUSTUP_TOOLCHAIN" => Some("1.91.0".into()),
            _ => None,
        };
        let deps = |grants: &[&str]| json!({"extractor": "cargo-dependencies", "execution": {"environment": grants}});
        // Granted only HOME, the extractor uses ~/.rustup and the project's pin, whatever this shell says.
        let home_only = deps(&["HOME", "USERPROFILE"]);
        let pinned = |pin: &str| super::rustup_toolchain(&home_only, Some(pin.into()), super::granted(&home_only, shell));
        assert_eq!(pinned("1.91.0"), None);
        assert!(pinned("1.90.0").is_some());
        // A granted RUSTUP_TOOLCHAIN comes before the pin.
        let toolchain = deps(&["HOME", "USERPROFILE", "RUSTUP_TOOLCHAIN"]);
        assert_eq!(
            super::rustup_toolchain(&toolchain, Some("1.90.0".into()), super::granted(&toolchain, shell)),
            None
        );
        // A granted RUSTUP_HOME is where the toolchain must be.
        let custom_home = deps(&["HOME", "USERPROFILE", "RUSTUP_HOME"]);
        let missing = super::rustup_toolchain(&custom_home, Some("1.91.0".into()), super::granted(&custom_home, shell));
        assert!(missing.is_some());
    }
}
