//! The Python a project says it needs, and whether an interpreter is too old to parse it. The interpreter parses
//! the project's sources with its own `ast`, so one older than the project's `requires-python` fails on syntax it
//! doesn't know yet (`except A, B:` before 3.14, `match` before 3.10). `projections explore` and `doctor` report that
//! as a need before anything runs, and the extraction's parse failure names it ([`unmet`]).
//!
//! Only the lower bound counts: a newer interpreter still parses older syntax, so a project's upper bound
//! (`<3.13`) doesn't stop it. And only the minor version: syntax changes with Python's minor versions, so 3.12.3
//! parses what `>=3.12.4` allows.

use crate::constants::{PYPROJECT, SETUP_CFG, SETUP_PY};
use serde_json::Value;

/// A project's declared Python requirement: the file that declares it, relative to the project, and its specifier.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Requirement {
    pub file: String,
    pub specifier: String,
}

/// The requirement of the project in `root` (relative to the project, empty for its root), from the first place that
/// declares one: `pyproject.toml`'s `[project] requires-python` (`manifest`, parsed), Poetry's
/// `[tool.poetry.dependencies] python`, `setup.cfg`'s `[options] python_requires`, then a literal
/// `python_requires="…"` in `setup.py`. `read` reads a file relative to the project, `None` when it is missing.
pub fn declared(manifest: Option<&Value>, root: &str, read: impl Fn(&str) -> Option<String>) -> Option<Requirement> {
    let found = |file: &str, specifier: Option<&str>| {
        specifier
            .map(str::trim)
            .filter(|specifier| !specifier.is_empty())
            .map(|specifier| Requirement {
                file: join(root, file),
                specifier: specifier.to_owned(),
            })
    };
    if let Some(manifest) = manifest {
        let declared = manifest["project"]["requires-python"]
            .as_str()
            .or_else(|| manifest["tool"]["poetry"]["dependencies"]["python"].as_str());
        if let Some(requirement) = found(PYPROJECT, declared) {
            return Some(requirement);
        }
    }
    if let Some(requirement) = read(&join(root, SETUP_CFG)).and_then(|text| found(SETUP_CFG, setup_cfg(&text).as_deref())) {
        return Some(requirement);
    }
    read(&join(root, SETUP_PY)).and_then(|text| found(SETUP_PY, setup_py(&text).as_deref()))
}

/// `setup.cfg`'s `python_requires` in its `[options]` section, with the indented lines that continue its value (one
/// left empty on the key's own line, as in `python_requires =` followed by an indented `>=3.14`).
fn setup_cfg(text: &str) -> Option<String> {
    let mut in_options = false;
    let mut lines = text.lines();
    while let Some(line) = lines.next() {
        let line = line.trim();
        if line.starts_with('[') {
            in_options = line == "[options]";
            continue;
        }
        if !in_options {
            continue;
        }
        let Some((key, value)) = line.split_once(['=', ':']) else {
            continue;
        };
        if key.trim() == "python_requires" {
            let continued = lines
                .by_ref()
                .take_while(|line| line.starts_with([' ', '\t']) && !line.trim().is_empty())
                .map(str::trim)
                .filter(|line| !line.starts_with(['#', ';']));
            let parts: Vec<&str> = std::iter::once(value.trim())
                .chain(continued)
                .filter(|part| !part.is_empty())
                .collect();
            return Some(parts.join(" "));
        }
    }
    None
}

/// A literal `python_requires="…"` (or `'…'`) argument in `setup.py`: the first mention, outside a comment, followed
/// by `=` and a string. A computed one isn't read, and the source isn't tokenized, so a string that spells the
/// argument out would be read as one.
fn setup_py(text: &str) -> Option<String> {
    const KEYWORD: &str = "python_requires";
    text.lines().find_map(|line| {
        let code = line.split_once('#').map_or(line, |(code, _)| code);
        code.match_indices(KEYWORD).find_map(|(at, _)| {
            let identifier = |character: char| character.is_alphanumeric() || character == '_';
            if code[..at].chars().next_back().is_some_and(identifier) {
                return None;
            }
            let after = code[at + KEYWORD.len()..].trim_start().strip_prefix('=')?.trim_start();
            let quote = after.chars().next().filter(|quote| matches!(quote, '"' | '\''))?;
            let (value, _) = after[1..].split_once(quote)?;
            Some(value.to_owned())
        })
    })
}

/// A Python version, `major.minor.micro`, as `python --version` prints it (`Python 3.12.3`) or a specifier names it;
/// missing parts are `0`, and a pre-release's suffix (`3.14.0rc1`) is ignored.
pub fn version(text: &str) -> Option<(u64, u64, u64)> {
    let text = text.trim();
    let text = text.strip_prefix("Python").unwrap_or(text).trim();
    let mut parts = [0; 3];
    for (index, part) in text.split('.').take(parts.len()).enumerate() {
        let digits: String = part.chars().take_while(char::is_ascii_digit).collect();
        if digits.is_empty() {
            if index == 0 {
                return None;
            }
            break;
        }
        parts[index] = digits.parse().ok()?;
        if digits.len() != part.len() {
            break;
        }
    }
    Some((parts[0], parts[1], parts[2]))
}

/// The oldest `major.minor` the specifier accepts some release of: the highest of its lower bounds (`>=`, `>`, `~=`,
/// `==` and `===`, and Poetry's `^`, `~` and bare version, `3.14` or `3.14.*`). `None` when it has none, or when one of
/// Poetry's `||` alternatives has none.
pub fn oldest(specifier: &str) -> Option<(u64, u64)> {
    specifier.split("||").map(oldest_of).collect::<Option<Vec<_>>>()?.into_iter().min()
}

/// The specifier operators that set a lower bound: PEP 440's, then Poetry's caret and tilde.
const LOWER_BOUNDS: [&str; 7] = ["===", "~=", "==", ">=", ">", "^", "~"];

/// The oldest `major.minor` one alternative (comma-separated clauses) accepts.
fn oldest_of(alternative: &str) -> Option<(u64, u64)> {
    alternative
        .split(',')
        .filter_map(|clause| {
            let clause: String = clause.chars().filter(|character| !character.is_whitespace()).collect();
            // Longer operators first, so `>=` isn't read as `>`. `>3.13` still accepts 3.13.1, so its minor counts.
            // Poetry's bare version (`3.14`, `3.14.*`) is an exact one, so a lower bound too.
            let rest = LOWER_BOUNDS
                .iter()
                .find_map(|operator| clause.strip_prefix(operator))
                .or_else(|| clause.starts_with(|first: char| first.is_ascii_digit()).then_some(clause.as_str()))?;
            let (major, minor, _) = version(rest)?;
            Some((major, minor))
        })
        .max()
}

/// Why an interpreter reporting `version` (`Python 3.12.3`), named `interpreter`, can't parse a project that declares
/// `requirement`, or `None` when it can or either can't be read: older than the oldest Python the project accepts.
pub fn unmet(requirement: &Requirement, interpreter: &str, version: &str) -> Option<String> {
    let (major, minor, _) = self::version(version)?;
    let needed = oldest(&requirement.specifier)?;
    ((major, minor) < needed).then(|| {
        let (needed_major, needed_minor) = needed;
        format!(
            "{} requires Python {}, but {interpreter} is Python {major}.{minor}, which can't parse syntax newer than its own: \
             install Python {needed_major}.{needed_minor} or newer and set inputs.python to it \
             (python{needed_major}.{needed_minor} on PATH, or its absolute path)",
            requirement.file, requirement.specifier
        )
    })
}

/// `relative` inside `directory`, both relative to the project; empty means the project itself.
fn join(directory: &str, relative: &str) -> String {
    if directory.is_empty() {
        relative.to_owned()
    } else {
        format!("{directory}/{relative}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_oldest_python_a_specifier_accepts_is_its_highest_lower_bound() {
        assert_eq!(oldest(">=3.14,<4.0"), Some((3, 14)));
        assert_eq!(oldest(">= 3.10, != 3.11.*"), Some((3, 10)));
        assert_eq!(oldest("~=3.12.1"), Some((3, 12)));
        assert_eq!(oldest("==3.11.*"), Some((3, 11)));
        assert_eq!(oldest(">3.9,>=3.10"), Some((3, 10)));
        assert_eq!(oldest(">=3.13.0rc1"), Some((3, 13)));
        // Poetry's caret and alternatives.
        assert_eq!(oldest("^3.11"), Some((3, 11)));
        assert_eq!(oldest(">=3.8,<3.9 || >=3.10"), Some((3, 8)));
        assert_eq!(oldest("3.14"), Some((3, 14)));
        assert_eq!(oldest("3.14.*"), Some((3, 14)));
        // Only upper bounds or exclusions: any older Python is accepted.
        assert_eq!(oldest("<3.13"), None);
        assert_eq!(oldest("!=3.10.*"), None);
        assert_eq!(oldest("*"), None);
        assert_eq!(oldest("<3.8 || >=3.10"), None);
    }

    #[test]
    fn an_interpreter_older_than_the_requirement_is_unmet_naming_the_input() {
        let requirement = Requirement {
            file: "backend/pyproject.toml".to_owned(),
            specifier: ">=3.14,<4.0".to_owned(),
        };
        let message = unmet(&requirement, "python3", "Python 3.12.3\n").unwrap();
        assert!(
            message.starts_with("backend/pyproject.toml requires Python >=3.14,<4.0, but python3 is Python 3.12"),
            "{message}"
        );
        assert!(message.contains("install Python 3.14 or newer and set inputs.python"), "{message}");
        assert_eq!(unmet(&requirement, "python3", "Python 3.14.0"), None);
        // Newer than the upper bound still parses; the micro version doesn't change syntax.
        assert_eq!(unmet(&requirement, "python3", "Python 4.0.1"), None);
        let micro = Requirement {
            specifier: ">=3.12.4".to_owned(),
            ..requirement
        };
        assert_eq!(unmet(&micro, "python3", "Python 3.12.3"), None);
        assert_eq!(unmet(&micro, "python3", "not a version"), None);
    }

    #[test]
    fn the_requirement_is_read_from_pyproject_then_setup_cfg_then_setup_py() {
        let none = |_: &str| None;
        let pep621 = json!({"project": {"requires-python": ">=3.14"}});
        assert_eq!(
            declared(Some(&pep621), "backend", none),
            Some(Requirement {
                file: "backend/pyproject.toml".to_owned(),
                specifier: ">=3.14".to_owned()
            })
        );
        let poetry = json!({"tool": {"poetry": {"dependencies": {"python": "^3.11"}}}});
        assert_eq!(declared(Some(&poetry), "", none).unwrap().specifier, "^3.11");
        let unset = json!({"project": {"name": "acme"}});
        let files = |file: &str| match file {
            "setup.cfg" => Some("[metadata]\nname = acme\n\n[options]\npackages = find:\npython_requires = >=3.10\n".to_owned()),
            "lib/setup.py" => Some("setup(\n    name='acme',\n    python_requires = '>=3.9',\n)\n".to_owned()),
            _ => None,
        };
        assert_eq!(
            declared(Some(&unset), "", files),
            Some(Requirement {
                file: "setup.cfg".to_owned(),
                specifier: ">=3.10".to_owned()
            })
        );
        assert_eq!(
            declared(Some(&unset), "lib", files),
            Some(Requirement {
                file: "lib/setup.py".to_owned(),
                specifier: ">=3.9".to_owned()
            })
        );
        assert_eq!(declared(Some(&unset), "", none), None);
        assert_eq!(declared(None, "", |_| Some("setup(python_requires=MINIMUM)\n".to_owned())), None);
    }

    #[test]
    fn setup_files_are_read_past_continuation_lines_and_comments() {
        let continued = |file: &str| {
            (file == "setup.cfg")
                .then(|| "[options]\npython_requires =\n    >=3.14\n    # not yet 4\n    ,<4\npackages = find:\n".to_owned())
        };
        assert_eq!(declared(None, "", continued).unwrap().specifier, ">=3.14 ,<4");
        let commented = |file: &str| {
            (file == "setup.py").then(|| {
                "# python_requires='>=3.14' once we drop 3.9\n# see python_requires below\nsetup(\n    tests_python_requires='>=3.13',\n    python_requires='>=3.9',  # python_requires='>=3.12'\n)\n".to_owned()
            })
        };
        assert_eq!(declared(None, "", commented).unwrap().specifier, ">=3.9");
    }
}
