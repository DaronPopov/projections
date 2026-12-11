---
description: "TypeScript packages' public API (typescript-public-api)"
---

# TypeScript public api — `typescript-public-api`

Discovery precedence:

1. Explicit `inputs.entrypoints`.
2. Each package's `exports`, including subpaths and conditions (`types` takes
   precedence over runtime conditions), or `types`/`typings` when `exports` is
   absent.

Format conditions (`import`, `require`, `module`, `module-sync`, `default`) and
type conditions (`types`, `types@<range>`) never label an entry; their sources
are combined under the subpath. Any other condition (`react-server`, `node`,
`browser`) that resolves to a different source than the default is its own
entry, its subpath labelled with the conditions leading to it:
`./query (react-server)`, or `. (react-server, node)` when nested. A condition
resolving to the same sources as the default, or as its enclosing condition,
adds nothing; a subpath whose conditions all resolve to the same sources is one
unlabelled entry, default or not. TypeScript takes the first matching key, so a
condition after `types` or `default` is never reached and adds nothing. Labelled
subpaths are valid `inputs.entrypoints` keys.

Example:

```json
{
  "extractor": "typescript-public-api",
  "renderer": "api",
  "inputs": {
    "tsconfig": "packages/client/tsconfig.json",
    "entrypoints": {
      ".": "packages/client/src/index.ts",
      "./testing": "packages/client/src/testing.ts"
    }
  }
}
```

One definition can show several packages' APIs in one picture: list each
package's tsconfig in `inputs.tsconfigs` and, when they need explicit entry
points, give `inputs.entrypoints` as an array of subpath maps, one per package
(`[{".": "packages/a/src/index.ts"}, {".": "packages/b/src/index.ts"}]`).
`projections explore` proposes one such definition for a repository's packages.

`inputs.tsconfig` may sit anywhere in the repository, beside the definition for
example: its `include` and `files` resolve relative to its own directory, as the
compiler resolves them, so `"include": ["../../../packages/client/src"]` selects
that package's sources. With `inputs.entrypoints`, the program's roots are the
entry points and their covering tsconfig's ambient declarations (`.d.ts` files
and files with `declare global`), with that tsconfig's options, so only what
they import is parsed and checked. A tsconfig's tests and scripts, whose
dependencies may not be installed, are left out. The ambient type packages the
tsconfig's whole program loads stay, whatever loaded them (an `@types/node` only
a test file references, say), as `tsc -p` compiles the sources with them: they
add globals, never declarations of the API, and no package owns them, so a root
`package.json` with a workspace package's name doesn't collide with that
package. Without entry points, every file the tsconfig includes is checked. An
error in an entry point or a file declaring the public API, or an unresolved
type in a signature, fails extraction and suggests `inputs.entrypoints`. When
modules don't resolve, the failure says what they need: an install for a package
that isn't installed, a generating step for a generated client none of whose
generated output was loaded (`prisma generate` for `@prisma/client`), a step
that generates or builds a file the sources import by path, and declarations for
a JavaScript module that has none. The failure names each unresolved type and
the file and line that write it, since TypeScript reports no error for one in a
declaration file it skips under `skipLibCheck`. A type is unresolved when the
checker can't resolve its name or module; without `noImplicitAny`, a name
imported from a module that resolves to JavaScript without declarations is
`any`, as TypeScript types it, and so is an inferred type that indexes a type
with no index signature for the key, which TypeScript reports only under
`noImplicitAny` (TS7053). Other errors don't reach the API's types; they are
printed as a warning and listed in `metadata.limitations`. When
`inputs.tsconfig` is omitted, each entry point is checked under the nearest
`tsconfig.json` above it only, so its `paths` and `baseUrl` apply, or under the
default options if there is none. A tsconfig inside a package selects only that
package's API, even if it includes sources from another package.

Project references resolve like an editor: imports read a referenced project's
source files without built declarations, and a `composite` project does not have
to list every file its roots import. Referenced projects are dependencies, not
part of the API, unless a solution tsconfig (`"files": []` with `references`)
selects them.

Export wildcard targets match modules in the selected program and substitute the
matched text, which may span directories as in Node's subpath patterns, into the
public subpath. Tests (`*.test.*`, `*.spec.*`), files in tests or tooling
directories under the pattern (`__tests__`, `fixtures`, `scripts` and the like)
and declaration files a pattern of sources (`*.ts`) catches aren't the package's
API, so they are left out. A pattern of modules reaches a declaration file
through the module it declares, as TypeScript resolves it: `./types/*` to
`./types/*` exposes `types/payload.d.ts` as `./types/payload.js`, and `./*` to
`./lib/*.js` exposes `lib/one.d.ts` as `./one`, in place of `lib/one.js`. A
wildcard reaches a declaration through every module that re-exports it, but
reports it once: under a subpath of its own when one exports it, else under the
wildcard subpath of the module declaring it, else under the first that
re-exports it. `inputs.entrypoints` takes a pattern too
(`{"./*": "packages/client/src/*.ts"}`), expanded the same way, so a package
exposing every module is one entry rather than one per file, beside any fixed
subpaths. A revision where such a pattern matches no files records it as a
missing input. A types entry that isn't a module but a bundle of ambient module
declarations (`declare module "pkg" { … }`, `declare module "pkg/sub" { … }`, as
dts-buddy writes) gives each subpath the block declaring its specifier, the
package name followed by the subpath. JavaScript targets can resolve same-stem
TS/declaration files. Subpaths exporting only data or styles (`./package.json`,
`./styles.css`) are skipped. Build-output targets like `dist/index.d.mts`
(present only if committed) map back to sources via a tsconfig's `outDir` or
`declarationDir` and `rootDir` (or the common source directory), or via
`package.json` `typesVersions`. Sources are never guessed from directory names;
if nothing maps a target, the error says so and suggests source entrypoints.
Format conditions' surfaces are combined, and conflicting definitions of the
same public export fail instead of arbitrarily choosing one condition.
Unsupported/unresolvable export targets need explicit entrypoints.

Export IDs comprise package name, public subpath and exported name, not
declaration filenames. Reexports and import aliases resolve through the checker.
Callable overloads, generic constraints/defaults, type predicates, type aliases,
mapped types, interfaces, classes, public/protected instance members, static
members, constructors, index signatures and interface call/construct signatures
are recorded. Unrelated object members, union constituents and exports are
sorted, never left in the checker's order, which follows type IDs that unrelated
code shifts; overloads retain checker order for functions, methods, constructors
and structural call/construct signatures. Intersection operands also retain
checker order because they can compose overloads. Signatures write a type by
name when it is exported, comes from a declaration file, or is a type alias,
interface, class or enum declared in another package; an alias names a union or
intersection too, at any depth, so a union an alias names stays named inside
another union (`JSXElementConstructor<any> | string`) rather than spread into
its constituents. A reference's trailing type arguments equal to their
parameters' defaults are left out, as the source leaves them out
(`children: ReactElement`, not
`ReactElement<unknown, string | JSXElementConstructor<any>>`). An argument other
than its default stays; one written equal to its default is left out too, since
TypeScript gives `Pair<string, string>` and `Pair<string>` the same type. A
default naming an earlier parameter (`B = A`) is that parameter's argument, and
one computed from the parameters (`C = Array<A>`) is kept, as its arguments
can't be told from it. An unexported type alias, interface, class or enum
declared in the same package is expanded up to 320 characters so changes to a
function's internal return interface remain observable; longer expansions are
written by name. Anonymous object types are expanded. A value's own type is
written `typeof` it for a module, class or enum (`typeof globalThis`, a class's
constructor) and expanded for a function or member, never written as the value's
name. Members keyed by a unique symbol use the symbol (`[ Symbol . iterator ]`)
rather than the compiler's internal symbol ID, which changes after unrelated
edits. Members are written as their declarations write them: `boolean` rather
than `false | true`, a type that is only one call or construct signature as a
function type (`() => void`), an optional method as a method
(`handler?(event: string): void`), an optional member's or parameter's type
without the `undefined` its optionality adds unless its annotation writes one,
and keys quoted only when they aren't identifiers. An exported enum is written
as it is declared, `enum Level { Low = 0, High = 1 }`, with `const` or `declare`
when the source has them and its members in source order with their constant
values, as a declaration file writes them (a member whose value isn't constant
has none), and without the index signature of a numeric enum's reverse map,
which `enum` implies. An enum merged with a namespace is written as its value's
type, which holds the namespace's members too. A parameter's, property's, return
or type parameter's type written as a non-generic indexed access through a named
type (`ClientOptions['options']`) is written as that access, in its signature
and contract facts, rather than resolved. Private fields, private methods,
`#private` members and all implementation bodies are excluded. Class export
entities retain `data.contract.native.nominalBrand` and `staticNominalBrand`
markers for private instance/static members, including `#private`, so adding
nominal branding changes the API without revealing private names, types or
bodies. Protected members remain because they affect subclass consumers. Source
evidence can change without semantic equality changing.

Limitations: this is a static checker surface, not a declaration emitter or
complete ABI compatibility checker. Overload order is conservatively preserved
even for disjoint signatures: utility-type inference can observe the last
overload. Nominal-brand markers record presence, not the identity/count of
private declarations. Advanced conditional/mapped/template types fall back to
the compiler's type printer, with their union constituents and object properties
sorted the same way. Recursive structures use named backreferences: a type
recurring in its own expansion, including generic instantiations
(`Observable<Observable<T>>`), is written by name; expansion stops 24 types
deep. Separate programs with different compiler options do not reconcile
divergent interpretations of the same source. Project-reference builds are not
run.

A grouped definition (`inputs.tsconfigs` with several packages, as
`projections explore` proposes) that runs out of Node's heap at a revision asks
the runner to run it again reading apart, with a fresh timeout of the same size
([reading apart](../../../docs/contracts/extractors.md#reading-apart)), and is
then read one tsconfig at a time (the Node helper's `--only <tsconfig>`), each
announced on stderr so a timeout names the one it was reading, from the group's
own request. Every selected tsconfig is still parsed, so the compiler, the
owners of entry points (the nearest selected tsconfig above their sources, else
the first), adoption and the API packages chosen are the group's; only the
programs that tsconfig is the origin of are built, for the items of
`inputs.entrypoints` it owns. The extractions are merged, every entity and
relationship once, with a limitation saying so. A tsconfig that holds none of
the group's API adds nothing; a package that runs out of heap alone fails with
an error naming its tsconfig; an item naming several tsconfigs' sources can't be
read apart; and packages read alone that report one ID differently fail, as
their exports would conflict read together.

Each declaration also carries `data.contract`, its
[language-neutral contract facts](../../../docs/reference/schemas/api.md#contract):
its kind of declaration (with TypeScript's word for it as `term`, such as
`namespace`), its call signatures' parameters and return types, member modifiers
and visibility, and heritage clauses as `supertypes`, with every type as the
checker's text and its union constituents (each literal with the primitive it
widens to). Only `contract.native.nominalBrand` and `staticNominalBrand` are
TypeScript's own: a class with private (static) members, which TypeScript
compares nominally. The extraction declares `metadata.ecosystem: "typescript"`.
The [`api-compatibility` comparator](../../comparators/api-compatibility)
classifies changes from them; see
[API compatibility](../../../docs/models/api-compatibility.md#typescript-assignability-over-the-checkers-types).

The shared TypeScript input contract and runtime requirements (Node.js and the
repository's own `typescript`) are described in
[TypeScript support](../typescript-support/README.md).
