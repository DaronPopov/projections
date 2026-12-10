//! Codegen spec files, TypeScript or Flow, read as codegen reads them: a file is a spec when its name starts with
//! `Native` (a TurboModule) or ends with `NativeComponent` (a Fabric component). A module spec's `Spec` interface,
//! named by `TurboModuleRegistry.get<Spec>('Name')` or `getEnforcing`, lists its methods, constants and events; a
//! component spec's props type, named by `codegenNativeComponent<Props>('Name')`, lists its props and events, and
//! `codegenNativeCommands<Commands>({supportedCommands})` its commands.

use crate::lex::{Lines, close, depths, squash, strip};
use regex::Regex;
use std::sync::LazyLock;

/// What a spec member is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Method,
    /// A module's `EventEmitter` or a component's `DirectEventHandler` / `BubblingEventHandler` prop.
    Event,
    Prop,
    Command,
}

impl Role {
    pub fn kind(self) -> &'static str {
        match self {
            Role::Method | Role::Command => "method",
            Role::Event => "event",
            Role::Prop => "property",
        }
    }
}

/// One member of a spec, its signature written as a declaration (`add(a: number): Promise<number>`,
/// `progress: Float`), whitespace squashed.
#[derive(Clone, Debug)]
pub struct Member {
    pub name: String,
    pub role: Role,
    pub signature: String,
    pub optional: bool,
    pub line: usize,
}

/// The platform a spec file's name limits it to (`NativeFoo.ios.ts`), when it has one.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Only {
    Ios,
    Android,
}

#[derive(Clone, Debug)]
pub struct ModuleSpec {
    pub path: String,
    /// The file's name without extension or platform: what codegen names generated code after (`NativeClipboard` →
    /// `NativeClipboardSpec`, `NativeClipboardSpecJSI`, `NativeClipboardCxxSpec`).
    pub haste: String,
    /// The name the module is registered and looked up by.
    pub name: String,
    pub only: Option<Only>,
    pub members: Vec<Member>,
    pub line: usize,
}

#[derive(Clone, Debug)]
pub struct ComponentSpec {
    pub path: String,
    pub haste: String,
    pub name: String,
    pub only: Option<Only>,
    pub members: Vec<Member>,
    pub line: usize,
}

/// What one spec file declares.
#[derive(Debug, Default)]
pub struct SpecFile {
    pub modules: Vec<ModuleSpec>,
    pub components: Vec<ComponentSpec>,
}

const EXTENSIONS: [&str; 4] = [".ts", ".tsx", ".js", ".jsx"];

/// The name codegen reads a spec file by, and the platform it is limited to: `src/NativeFoo.ios.ts` is `NativeFoo` on
/// iOS. `None` for a file that isn't a spec by codegen's rule: a name starting `Native` or ending `NativeComponent`,
/// not a type declaration, `NativeUIManager` or a test.
pub fn spec_name(path: &str) -> Option<(String, Option<Only>)> {
    if path.ends_with(".d.ts") || path.contains("__tests") || path.contains("__mocks__") {
        return None;
    }
    let file = path.rsplit('/').next().unwrap_or(path);
    let stem = EXTENSIONS.iter().find_map(|extension| file.strip_suffix(extension))?;
    let (stem, only) = if let Some(stem) = stem.strip_suffix(".ios") {
        (stem, Some(Only::Ios))
    } else if let Some(stem) = stem.strip_suffix(".android") {
        (stem, Some(Only::Android))
    } else {
        (stem, None)
    };
    let spec = (stem.len() > "Native".len() && stem.starts_with("Native"))
        || (stem.len() > "NativeComponent".len() && stem.ends_with("NativeComponent"));
    (spec && stem != "NativeUIManager" && !stem.contains('.')).then(|| (stem.to_owned(), only))
}

static REGISTRY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"TurboModuleRegistry\s*\.\s*(?:getEnforcing|get)\s*<\s*([A-Za-z_$][\w$]*)\s*>\s*\(\s*['"]([^'"]+)['"]"#).unwrap()
});
static COMPONENT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"codegenNativeComponent\s*<\s*([A-Za-z_$][\w$]*)\s*>\s*\(\s*['"]([^'"]+)['"]"#).unwrap());
static COMMANDS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"codegenNativeCommands\s*<\s*([A-Za-z_$][\w$]*)\s*>\s*\(\s*\{[^}]*supportedCommands\s*:\s*\[([^\]]*)\]").unwrap()
});
static MEMBER_START: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*(?:readonly\s+|\+|-)?[A-Za-z_$][\w$]*\??\s*[(:<]").unwrap());
static NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?:readonly\s+|\+|-)?\s*([A-Za-z_$][\w$]*)(\?)?\s*").unwrap());

/// Whether `source` registers a TurboModule or declares a native component, as this reader finds them.
pub fn declares(source: &str) -> bool {
    let source = strip(source);
    REGISTRY.is_match(&source) || COMPONENT.is_match(&source)
}

/// The modules and components the spec file at `path` declares.
pub fn read(path: &str, source: &str) -> SpecFile {
    let mut file = SpecFile::default();
    let Some((haste, only)) = spec_name(path) else { return file };
    let text = strip(source);
    let lines = Lines::new(&text);
    for registry in REGISTRY.captures_iter(&text) {
        let members = object_members(&text, &registry[1], &lines).unwrap_or_default();
        file.modules.push(ModuleSpec {
            path: path.to_owned(),
            haste: haste.clone(),
            name: registry[2].to_owned(),
            only,
            members: members.into_iter().map(module_member).collect(),
            line: lines.at(registry.get(0).map_or(0, |m| m.start())),
        });
    }
    for component in COMPONENT.captures_iter(&text) {
        let mut members: Vec<Member> = object_members(&text, &component[1], &lines)
            .unwrap_or_default()
            .into_iter()
            .map(prop)
            .collect();
        if let Some(commands) = COMMANDS.captures(&text) {
            let supported: Vec<String> = commands[2]
                .split(',')
                .filter_map(|name| crate::lex::literal(name.trim()).map(str::to_owned))
                .collect();
            for member in object_members(&text, &commands[1], &lines).unwrap_or_default() {
                if supported.contains(&member.name) {
                    members.push(command(member));
                }
            }
        }
        file.components.push(ComponentSpec {
            path: path.to_owned(),
            haste: haste.clone(),
            name: component[2].to_owned(),
            only,
            members,
            line: lines.at(component.get(0).map_or(0, |m| m.start())),
        });
    }
    file
}

/// A member as written: its name, whether it is optional, and the rest after the name (`(a: number): void` or
/// `: (a: number) => void` or `: Float`).
struct Raw {
    name: String,
    optional: bool,
    rest: String,
    line: usize,
}

/// The members of the object type named `name` in `text`: an `interface Name … {` or a `type Name = …{` (Flow's
/// `$ReadOnly<{| … |}>` and TypeScript's `Readonly<{ … }>` included); `None` when neither is declared.
fn object_members(text: &str, name: &str, lines: &Lines) -> Option<Vec<Raw>> {
    let declaration = Regex::new(&format!(
        r"\b(?:interface\s+{0}\b[^{{]*|type\s+{0}\s*=[^{{]*)\{{",
        regex::escape(name)
    ))
    .ok()?;
    let found = declaration.find(text)?;
    let open = found.end() - 1;
    let end = close(text, open)?;
    let body = &text[open + 1..end];
    let body = body.trim_start_matches('|');
    let offset = end - body.len();
    let body = body.trim_end().trim_end_matches('|');
    Some(
        split(body)
            .into_iter()
            .filter_map(|(at, member)| raw(member, lines.at(offset + at)))
            .collect(),
    )
}

/// `body`'s members with their offsets: split at `;` and `,` outside brackets, and at a line break that starts the
/// next member (a line that begins with a name and `:`, `(` or `?`, after a line that doesn't continue a type).
fn split(body: &str) -> Vec<(usize, &str)> {
    let depth = depths(body);
    let bytes = body.as_bytes();
    let mut members = Vec::new();
    let mut start = 0;
    for (at, byte) in bytes.iter().enumerate() {
        let boundary = match byte {
            b';' | b',' => depth[at] == 0,
            b'\n' => {
                let before = body[start..at].trim_end();
                depth[at] == 0
                    && !before.is_empty()
                    && !["=>", "|", "&", ":", "(", ","].iter().any(|end| before.ends_with(end))
                    && MEMBER_START.is_match(&body[at + 1..])
            }
            _ => false,
        };
        if boundary {
            members.push((start, &body[start..at]));
            start = at + 1;
        }
    }
    members.push((start, &body[start..]));
    members
        .into_iter()
        .map(|(at, member)| (at + (member.len() - member.trim_start().len()), member.trim()))
        .filter(|(_, member)| !member.is_empty() && !member.starts_with("..."))
        .collect()
}

fn raw(member: &str, line: usize) -> Option<Raw> {
    let name = NAME.captures(member)?;
    let rest = member[name.get(0)?.end()..].trim();
    (rest.starts_with(':') || rest.starts_with('(') || rest.starts_with('<')).then(|| Raw {
        name: name[1].to_owned(),
        optional: name.get(2).is_some(),
        rest: rest.to_owned(),
        line,
    })
}

/// A function type written as a property (`: (a: number) => void`) as its parameters and return type.
fn arrow(rest: &str) -> Option<(String, String)> {
    let rest = rest.strip_prefix(':')?.trim();
    if !rest.starts_with('(') {
        return None;
    }
    let end = close(rest, 0)?;
    let ret = rest[end + 1..].trim().strip_prefix("=>")?.trim();
    Some((rest[1..end].to_owned(), ret.to_owned()))
}

/// A method written as one (`(a: number): void`, generics before it) as its parameters and return type.
fn method(rest: &str) -> Option<(String, String)> {
    let open = rest.find('(')?;
    let end = close(rest, open)?;
    let ret = rest[end + 1..].trim().strip_prefix(':').map_or("void", str::trim);
    Some((rest[open + 1..end].to_owned(), ret.to_owned()))
}

fn callable(raw: &Raw) -> Option<(String, String)> {
    if raw.rest.starts_with(':') {
        arrow(&raw.rest)
    } else {
        method(&raw.rest)
    }
}

fn declaration(name: &str, parameters: &str, ret: &str) -> String {
    squash(&format!("{name}({parameters}): {ret}"))
}

fn typed(raw: &Raw) -> String {
    let optional = if raw.optional { "?" } else { "" };
    squash(&format!("{}{optional}: {}", raw.name, raw.rest.trim_start_matches(':').trim()))
}

fn module_member(raw: Raw) -> Member {
    let (role, signature) = match callable(&raw) {
        Some((parameters, ret)) => (Role::Method, declaration(&raw.name, &parameters, &ret)),
        None if raw.rest.contains("EventEmitter<") => (Role::Event, typed(&raw)),
        None => (Role::Prop, typed(&raw)),
    };
    Member {
        name: raw.name,
        role,
        signature,
        optional: raw.optional,
        line: raw.line,
    }
}

fn prop(raw: Raw) -> Member {
    let role = if raw.rest.contains("EventHandler<") {
        Role::Event
    } else {
        Role::Prop
    };
    Member {
        signature: typed(&raw),
        name: raw.name,
        role,
        optional: raw.optional,
        line: raw.line,
    }
}

/// A command without its first parameter, the view it is sent to.
fn command(raw: Raw) -> Member {
    let (parameters, ret) = callable(&raw).unwrap_or_default();
    let depth = depths(&parameters);
    let rest = parameters
        .char_indices()
        .find(|(at, c)| *c == ',' && depth[*at] == 0)
        .map_or("", |(at, _)| &parameters[at + 1..]);
    Member {
        signature: declaration(&raw.name, rest, &ret),
        name: raw.name,
        role: Role::Command,
        optional: raw.optional,
        line: raw.line,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spec_files_are_named_as_codegen_names_them() {
        assert_eq!(spec_name("src/NativeClipboard.ts"), Some(("NativeClipboard".into(), None)));
        assert_eq!(
            spec_name("src/NativeClipboard.ios.js"),
            Some(("NativeClipboard".into(), Some(Only::Ios)))
        );
        assert_eq!(spec_name("src/RingNativeComponent.tsx"), Some(("RingNativeComponent".into(), None)));
        assert_eq!(spec_name("lib/typescript/NativeClipboard.d.ts"), None);
        assert_eq!(spec_name("src/Native.ts"), None);
        assert_eq!(spec_name("src/__tests__/NativeClipboard.ts"), None);
        assert_eq!(spec_name("src/Clipboard.ts"), None);
    }

    #[test]
    fn a_flow_module_spec_reads_as_its_typescript_twin() {
        let source = concat!(
            "// @flow strict\n",
            "import type {TurboModule} from 'react-native';\n",
            "\n",
            "export interface Spec extends TurboModule {\n",
            "  +getConstants: () => {|\n",
            "    +version: string,\n",
            "  |};\n",
            "  +add: (a: number, b: number) => Promise<number>;\n",
            "  +onChange: EventEmitter<string>;\n",
            "}\n",
            "\n",
            "export default (TurboModuleRegistry.get<Spec>('Calculator'): ?Spec);\n",
        );
        let file = read("js/NativeCalculator.js", source);
        let module = &file.modules[0];
        assert_eq!(
            (module.haste.as_str(), module.name.as_str(), module.line),
            ("NativeCalculator", "Calculator", 12)
        );
        let members: Vec<(&str, Role, &str, usize)> = module
            .members
            .iter()
            .map(|m| (m.name.as_str(), m.role, m.signature.as_str(), m.line))
            .collect();
        assert_eq!(
            members,
            [
                ("getConstants", Role::Method, "getConstants(): {| +version: string, |}", 5),
                ("add", Role::Method, "add(a: number, b: number): Promise<number>", 8),
                ("onChange", Role::Event, "onChange: EventEmitter<string>", 9),
            ]
        );
    }

    #[test]
    fn members_without_semicolons_split_at_lines() {
        let source = concat!(
            "interface Spec extends TurboModule {\n",
            "  getString(): Promise<string>\n",
            "  setString(\n",
            "    content: string,\n",
            "  ): void\n",
            "  isOn: () =>\n",
            "    boolean\n",
            "}\n",
            "TurboModuleRegistry.getEnforcing<Spec>('X')",
        );
        let module = &read("NativeX.ts", source).modules[0];
        let signatures: Vec<&str> = module.members.iter().map(|m| m.signature.as_str()).collect();
        assert_eq!(
            signatures,
            [
                "getString(): Promise<string>",
                "setString(content: string): void",
                "isOn(): boolean"
            ]
        );
    }

    #[test]
    fn a_flow_component_reads_props_events_and_commands() {
        let source = concat!(
            "type NativeProps = $ReadOnly<{|\n",
            "  ...ViewProps,\n",
            "  color?: ?ColorValue,\n",
            "  onTap?: ?BubblingEventHandler<Event>,\n",
            "|}>;\n",
            "interface NativeCommands {\n",
            "  +scrollTo: (viewRef: React.ElementRef<HostComponent<NativeProps>>, x: Int32, animated: boolean) => void;\n",
            "  +hidden: (viewRef: React.ElementRef<HostComponent<NativeProps>>) => void;\n",
            "}\n",
            "export const Commands: NativeCommands = codegenNativeCommands<NativeCommands>({\n",
            "  supportedCommands: ['scrollTo'],\n",
            "});\n",
            "export default (codegenNativeComponent<NativeProps>('Scroller'): HostComponent<NativeProps>);",
        );
        let component = &read("ScrollerNativeComponent.js", source).components[0];
        assert_eq!(component.name, "Scroller");
        let members: Vec<(&str, Role, &str)> = component
            .members
            .iter()
            .map(|m| (m.name.as_str(), m.role, m.signature.as_str()))
            .collect();
        assert_eq!(
            members,
            [
                ("color", Role::Prop, "color?: ?ColorValue"),
                ("onTap", Role::Event, "onTap?: ?BubblingEventHandler<Event>"),
                ("scrollTo", Role::Command, "scrollTo(x: Int32, animated: boolean): void"),
            ]
        );
    }
}
