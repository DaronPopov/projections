# React Native native modules

This extractor follows what binds a React Native repository's languages
together: codegen. It lists each TurboModule and Fabric component the
repository's specs declare, with every method, event, prop and command, and
names the Objective-C, Swift, Kotlin, Java or C++ class that implements each one
on each platform. Legacy bridge modules and view managers that no spec declares
are listed too, marked legacy. When you compare two revisions in a pull request,
it answers one question: does the native code on every platform still match the
JavaScript contract?

<!-- generated: facts -->

<!-- end generated: facts -->

## When to use it

Use this extractor in a React Native library or app that ships its own native
modules or components: one written with `create-react-native-library`, an app
with modules under `ios/` and `android/`, or a monorepo of either. A change to a
module touches a TypeScript spec, an Objective-C++ class, a Kotlin class and
perhaps C++; this lines them up, so you can see at a glance that a method the
spec gained has no Android implementation, that a module was dropped on iOS
only, or that a legacy module became a TurboModule on both platforms.

It reads each revision's files: no Node, Metro, Gradle, Xcode, CocoaPods,
codegen run, network or `--trust`, so it's quick on any commit in your history.
Native modules your app installs from npm (autolinked from `node_modules`)
aren't read; code vendored into the repository is.

## What it reads

- **`codegenConfig`** in each `package.json`: where the specs are (`jsSrcsDir`)
  and the iOS classes `ios.modules` and `ios.components` (or the earlier
  `ios.modulesProvider` and `ios.componentProvider`) name. Only specs under
  their package's `jsSrcsDir` count, as codegen reads them.
- **Specs**, in TypeScript or Flow, named as codegen names them: `Native*.ts`
  for a module (`TurboModuleRegistry.getEnforcing<Spec>('Clipboard')` and its
  `Spec` interface: methods, `getConstants` and `EventEmitter` events) and
  `*NativeComponent.ts` for a component (`codegenNativeComponent<NativeProps>`,
  its props and events, and the commands `codegenNativeCommands` supports). A
  spec named `NativeFoo.ios.ts` is for iOS only.
- **iOS**: Objective-C and Objective-C++ classes, and the Swift classes
  `RCT_EXTERN_MODULE` exposes.
- **Android**: Kotlin and Java classes, and the `ReactPackage`,
  `BaseReactPackage` or `TurboReactPackage` that registers each.
- **C++**: pure C++ TurboModules.

It skips `node_modules`, `Pods`, `build`, `.gradle`, `.cxx`, `DerivedData`,
`generated`, `__tests__` and `__mocks__`.

A class implements a spec by conforming to what codegen generates from it:

| Spec                        | iOS                                                                                                                   | Android                                         | C++                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------- |
| `NativeClipboard.ts`        | conforms to `<NativeClipboardSpec>` or returns `NativeClipboardSpecJSI` from `getTurboModule:`, or `ios.modules` names it | extends `NativeClipboardSpec`                   | derives from `NativeClipboardCxxSpec` |
| `ProgressRingNativeComponent.ts` | provides `ProgressRingComponentDescriptor` or `ProgressRingCls()`, or `ios.components` names it                    | implements `ProgressRingManagerInterface`       | —                                |

A class that only registers the spec's name with the bridge (`RCT_EXPORT_MODULE`,
`ReactContextBaseJavaModule`) is listed too, marked as a bridge module without
the spec: the interop layer runs it, unchecked against the spec.

Each module or component is a row whose signature says what binds it
(`TurboModule spec NativeClipboard`, `Fabric component spec
ProgressRingNativeComponent`, `legacy bridge module`, `legacy view manager`).
Its attributes name, per platform, the class and language that implement it and,
on Android, the package that registers it:

```text
Clipboard   TurboModule spec NativeClipboard
            ios RNDTClipboard (Objective-C++)   android ClipboardModule (Kotlin) via DeviceToolkitPackage
```

Each method, event, prop and command is a row inside it, its signature as the
spec declares it (`getImage(): Promise<string | null>`), and its attributes say
whether each platform implements it: `implemented` or `missing`, and for an
event, `emitted` or `never emitted`. A legacy module's methods show each
platform's native declaration instead (`share:title:resolve:reject:`,
`share(url: String, title: String?, promise: Promise)`), since there is no spec.

## Options

<!-- generated: inputs -->

<!-- end generated: inputs -->

## What a comparison shows

The [`api`](../renderers/api.md) renderer lists each module and component with
its members nested inside it.

- **Added or removed modules, components and members.**
- **A platform that stops or starts implementing something**: a member's
  attribute changes from `implemented` to `missing` (a method the spec gained
  that Android doesn't implement, a prop iOS never reads), or a module's from
  its class to `missing` (a module removed on iOS only).
- **A legacy module migrated to a TurboModule** (or a view manager to Fabric):
  the same row, its signature changing from `legacy bridge module` to
  `TurboModule spec NativeShareSheet`, and its members' attributes from native
  declarations to `implemented`.
- **A changed signature** in a spec, marked in place.
- **A class renamed, moved to another language or registered differently**: the
  module's attribute changes.

Modules and components are identified by the name JavaScript uses
(`module:Clipboard`, `component:ProgressRing`), so they keep their identity
across platforms and across a migration. Line numbers are kept as evidence, not
data, so moving code within a file isn't a change.

The summary bar shows the total count and changes (`26 declarations +5 ~8`).

## Start from this definition

<!-- generated: definition -->

<!-- end generated: definition -->

## Limitations

- A platform implements a member when its class declares one by that name;
  parameter and return types aren't checked against the spec.
- iOS reads a prop when its component view accesses it on a props value
  (`newViewProps.progress`); an event counts as emitted when the code calls
  `on<Event>(` (iOS) or names `"top<Event>"` or `"on<Event>"` (Android, anywhere
  in its sources, so one component's event can count for another's).
- A pure C++ module's methods are checked in its C++ class; how Android
  registers it (`OnLoad.cpp`) isn't read.
- Expo Modules, Nitro Modules and hand-written JSI host objects bind differently
  and aren't read.
- Native modules installed from npm aren't read, only the repository's own and
  vendored code.

## Related

- [`api`](../renderers/api.md) — the renderer that lists the modules and their
  members.
- [`typescript-public-api`](typescript-public-api.md) — the library's
  TypeScript API, as its consumers import it.
- [`swift-public-api`](swift-public-api.md) and
  [`xcode-modules`](xcode-modules.md) — the iOS side on its own.
- [The default comparator](../comparators/default.md) — determines what changed
  between revisions.

## How it works

See the [package README](../../../packages/extractors/react-native-modules/README.md)
for how each language is read, how specs are linked to classes and how the
extraction is structured.

## Build your own

Consider writing a custom extractor if what binds your native code is something
else:

- **Expo Modules** (`ModuleDefinition` in Swift and Kotlin), **Nitro Modules**
  or JSI host objects your app installs itself.
- **Type-level checks**: comparing each native signature with the spec's types,
  which needs codegen's own schema (`npx @react-native/codegen`) run with
  `--trust`.
- **Autolinked dependencies**: the native modules your app installs from npm,
  read from `node_modules` after an install.

**In VS Code**, open the Projections view, select **+ New Projection…**, choose
**Write a custom extractor, renderer or comparator** › **Custom extractor**, and
pick a language. You can also choose **Ask an agent to write it** and describe
what you want to see.

**With the CLI**:

```sh
projections init <id> --language node --renderer api
```

An extractor can be any program that prints an extraction. Test your changes as
you go with `projections show -p <id> --trust`.
[Write your first extractor](../../guides/first-extractor.md) walks through a
complete example, and the [`api/v0` schema](../../reference/schemas/api.md)
documents the fields the `api` renderer expects.
