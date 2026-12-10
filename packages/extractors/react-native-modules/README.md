---
description: "A React Native repository's TurboModules, Fabric components and legacy bridge modules, linked through codegen to the iOS, Android and C++ classes that implement them (api/v0)"
---

# React Native native modules — `api/v0`

Reads what binds a React Native repository's languages together: the codegen
specs (`Native*.ts` for a TurboModule, `*NativeComponent.ts` for a Fabric
component, TypeScript or Flow), `codegenConfig` in each `package.json`, and the
Objective-C, Swift, Kotlin, Java and C++ classes that implement each spec, from
the revision's own files: no Node, Metro, Gradle, Xcode, CocoaPods, codegen run
or `--trust`. The user guide is
[its page](../../../docs/builtins/extractors/react-native-modules.md).

## Inputs

<!-- prettier-ignore -->
| Key | Meaning |
|---|---|
| `paths` | Directories to read; default the whole project, without `node_modules`, `Pods`, `build`, `.gradle`, `.cxx`, `DerivedData`, `generated`, `__tests__` and `__mocks__` |

The subject is the specs and native sources that declare a module or component:
a revision with none (before the library had any) is
[absent](../../../docs/contracts/extractions.md#presence).

## Reading each language

- `src/lex.rs` blanks comments (strings kept, every offset where it was), finds
  the bracket closing another, and squashes whitespace. Every language here
  shares C's comments and quotes, so one pass reads them all.
- `src/codegen.rs` reads `codegenConfig`: `name`, `type`, `jsSrcsDir`,
  `android.javaPackageName`, and the iOS classes `ios.modules` /
  `ios.components` (`className`) and the earlier `ios.modulesProvider` /
  `ios.componentProvider` name. A spec counts only under its package's
  `jsSrcsDir`, as codegen reads it; without any `codegenConfig`, any spec file
  outside `lib/`, `dist/` and `build/` does.
- `src/spec.rs` names spec files as codegen does (a name starting `Native` or
  ending `NativeComponent`, `.ios`/`.android` limiting it to one platform, not
  `.d.ts`) and reads `TurboModuleRegistry.get`/`getEnforcing<Spec>('Name')` with
  the `Spec` interface's members (methods written either way, `EventEmitter`
  events), `codegenNativeComponent<Props>('Name')` with its props (`interface`,
  TypeScript `Readonly<{…}>` or Flow `$ReadOnly<{|…|}>`, spreads skipped;
  `…EventHandler` props are events) and
  `codegenNativeCommands<Commands>({supportedCommands})`, a command's first
  parameter (the view) dropped.
- `src/ios.rs` reads `@interface` (superclass, protocols) and `@implementation`
  blocks: their methods by first selector part, `RCT_EXPORT_MODULE` (and
  `_NO_LOAD`, `PRE_REGISTERED`) and `+moduleName`, `RCT_EXPORT_METHOD`,
  `RCT_REMAP_METHOD` and the synchronous kinds, `RCT_EXTERN_MODULE` /
  `RCT_EXTERN_REMAP_MODULE` with `RCT_EXTERN_METHOD` for a Swift class,
  `RCT_EXPORT_VIEW_PROPERTY` and its kin, the class `getTurboModule:` makes
  (`NativeFooSpecJSI`, or a pure C++ module), the component descriptor it
  provides and `FooCls()`, and what its files read from props
  (`newViewProps.x`), emit as component events (`->onX(`) and as module events
  (`emitOnX`). Swift files are read only for the class an `@objc(Name)` exposes.
- `src/android.rs` reads Kotlin and Java classes: supertypes (generics and
  constructor arguments dropped), top-level functions with their `@ReactMethod`
  and `@ReactProp(name = …)` annotations, `@ReactModule(name = …)` or
  `getName()` resolved through string constants (`const val`,
  `static final String`) of the class or its file, `emitOnX(` calls, the classes
  a package constructs or names, and every `"topX"` / `"onX"` literal as an
  event name.
- `src/cpp.rs` reads classes deriving from `NativeFooCxxSpec<…>` and the methods
  they declare or define taking `jsi::Runtime&` first.

## Model

`src/build.rs` links each spec to one class per platform, by the code codegen
generates from it:

<!-- prettier-ignore -->
| Spec | iOS | Android | C++ |
|---|---|---|---|
| Module `NativeFoo` | conforms to `<NativeFooSpec>`, else returns `NativeFooSpecJSI`, else is named by `ios.modules`; else registers the spec's name with `RCT_EXPORT_MODULE` (bridge only) | extends `NativeFooSpec`; else a `ReactContextBaseJavaModule` registering the spec's name (bridge only) | derives from `NativeFooCxxSpec` |
| Component `Foo` | named by `ios.components`, else provides `FooComponentDescriptor`, else returned by `FooCls()`; else an `RCTViewManager` named `FooManager` or `Foo` | implements `FooManagerInterface`; else a view manager named `Foo` | — |

A module with a C++ class is checked there, and an iOS class that makes it
(`ios.modules`, or `getTurboModule:`) is its provider. Exported iOS classes and
Android `ReactContextBaseJavaModule` and view manager subclasses no spec binds
are legacy modules and view managers, merged across platforms by the name each
registers (an iOS view manager's without its `Manager` suffix).

<!-- prettier-ignore -->
| Entity | `id` | `kind` | `data` |
|---|---|---|---|
| A module | `module:<Name>` | `module` | `signature` (`TurboModule spec NativeFoo` or `legacy bridge module`), `name`, `binding` (`TurboModule` or `legacy`), `spec`, `codegen` (its `codegenConfig.name`), `implementations` (`{platform, class, language, path}`), `attributes` |
| A component | `component:<Name>` | `component` | as a module's, `Fabric component spec FooNativeComponent` or `legacy view manager`, `binding` `Fabric` or `legacy` |
| A method or command | `<container id>.<name>` | `method` | `signature` (as a declaration: `add(a: number): Promise<number>`; a legacy method's is `legacy bridge method`), `attributes` |
| An event | `<container id>.<name>` | `event` | `signature`, `optional`, `attributes` |
| A prop | `<container id>.<name>` | `property` | `signature`, `optional`, `attributes` |

A container's attributes name, per platform (`ios`, `android`, `cpp`), the class
and language implementing it, with notes: `via <Package>` (or
`not registered by a package`) on Android, `registered as "<name>"` when the
class registers another name than the spec's, `bridge module without the spec`
and `C++ module provider`; `missing` where the project has sources for a
platform but no class. A member's say `implemented` or `missing` (an event
`emitted` or `never emitted`); a legacy method's give each platform's native
declaration instead. Each container `contains` its members. Line numbers are in
`evidence` only, so code that moves isn't a change. Everything is
`authoritative`. `metadata` lists each `codegenConfig`, which platforms have
sources, and `limitations`.

## Tests

`tests/fixtures/device-toolkit/v1` and `v2` are a synthetic library in the shape
`create-react-native-library` writes: two TurboModules (Objective-C++ and
Kotlin, Objective-C++ and Java), a Fabric component, a legacy module and a
legacy Swift module behind `RCT_EXTERN_MODULE`, then a release that adds a
method only iOS implements, drops a module on iOS, migrates the legacy module to
a TurboModule, adds a prop only Android sets and adds a pure C++ TurboModule.
`tests/modules.rs` checks both and writes them as the api renderer's
`react-native-device-toolkit` scenario (`PROJECTIONS_UPDATE_GOLDEN=1` rewrites
them), with a spec bound only through the bridge and an unregistered Android
module. Each reader's unit tests cover its language.
