---
description: "A Rust crate's public API, from rustdoc JSON (rust-public-api)"
---

# Rust public API — `rust-public-api`

The public API of one library crate, read from rustdoc's JSON output: every item
reachable from the crate root through public modules and re-exports, with its
signature and the contract facts the
[Cargo SemVer reference](https://doc.rust-lang.org/cargo/reference/semver.html)'s
rules inspect. The built-in
[`api-compatibility` comparator](../../comparators/api-compatibility), which
explore proposes it with, classifies changes from them; see
[API compatibility](../../../docs/models/api-compatibility.md#rust-the-cargo-semver-reference).

```json
{
  "extractor": "rust-public-api",
  "renderer": "api",
  "inputs": {"toolchain": "nightly-2026-09-17", "package": "throttle"},
  "comparator": "api-compatibility",
  "execution": {"timeoutMs": 300000, "environment": ["HOME", "RUSTUP_HOME", "CARGO_HOME"]}
}
```

| Input                                          | Meaning                                                                                                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `manifestPath`                                 | `Cargo.toml` to document; default `Cargo.toml`                                                                                                               |
| `package`                                      | The package, in a workspace                                                                                                                                  |
| `toolchain`                                    | The rustup toolchain, passed as `RUSTUP_TOOLCHAIN`: a nightly, preferably pinned                                                                             |
| `features`, `allFeatures`, `noDefaultFeatures` | Cargo feature selection                                                                                                                                      |
| `rustflags`, `rustdocflags`                    | Flags for rustc (every crate built) and rustdoc, such as `["--cfg", "tokio_unstable"]`, passed as `CARGO_ENCODED_RUSTFLAGS` and `CARGO_ENCODED_RUSTDOCFLAGS` |
| `cargoPath`                                    | Cargo executable; default `cargo`                                                                                                                            |
| `rustdocJson`                                  | A rustdoc JSON file generated elsewhere; nothing is run, and no trust is needed                                                                              |

`projections explore` proposes a crate with the configuration docs.rs documents
it with: a `[package.metadata.docs.rs]` table's `features`, `all-features` and
`no-default-features`, and the `--cfg` flags of its `rustc-args` and
`rustdoc-args` as `rustflags` and `rustdocflags`, the latter after the
`--cfg docsrs` docs.rs always passes. Nothing else is enabled (never every
feature on its own), and a crate without the table keeps its default features.

A revision without the manifest (or `rustdocJson`), or without a `Cargo.toml`
that declares `package`, has an empty API, so a change that adds or removes the
crate compares as one.

Evidence names source files from the repository root. Cargo runs rustdoc in the
workspace root, so its span paths are relative to that, even when `manifestPath`
is a member's manifest: the extractor reads the root with
`cargo metadata --no-deps` after documenting the crate.

## Requirements

- The project's own Cargo, with a **nightly** toolchain: rustdoc's JSON output
  (`cargo rustdoc -- -Z unstable-options --output-format json`) is still
  unstable. The extractor never installs a toolchain; on a stable one it fails
  and says how to select a nightly. Pin the nightly so every revision is
  extracted the same way.
- rustdoc JSON **format 61** (rustdoc from nightly-2026-09-17). The format
  changes often; another version fails with the supported range rather than
  being misread.
- `--trust`: `cargo rustdoc` compiles the crate's build scripts and procedural
  macros. Importing `rustdocJson` needs no trust.

## Model

Each item's `data.contract` holds the
[language-neutral contract facts](../../../docs/reference/schemas/api.md#contract):
its `declaration` and, as `term`, rustdoc's kind of item (`trait-method`,
`associated-const`, `type-alias`, …). The facts only the Rust rules read are in
`contract.native`.

<!-- prettier-ignore -->
| Entity kind | Items | Contract facts | `native` |
|---|---|---|---|
| `crate`, `module` | The crate root and public modules | — | — |
| `struct`, `union`, `enum` | Types | `nonExhaustive`, `hiddenMembers` (private fields, stripped variants), `typeParameters` | `shape`, `repr`, `where` |
| `variant`, `field` | Enum variants, public fields (named or `0`, `1`, … for tuples) | `nonExhaustive`, `hiddenMembers`, `value` (the discriminant); `type` | `shape` |
| `trait` and its `method`, `type`, `constant` items | Traits | `sealed` (a supertrait outside the public API), `supertypes` (supertraits), `typeParameters`; items' `abstract` (no default), associated types' `constraints` | `unsafe`, `dynCompatible`, `where` |
| `function`, `method` | Free functions and inherent methods | `signatures` (parameters, `returns`, `typeParameters`) | `const`, `async`, `unsafe`, `abi` (when not `Rust`), `where` |
| `constant`, `static`, `type` | Constants, statics, type aliases | `type`, `value`, `readonly` (not `static mut`), `typeParameters` | `where` |
| `impl` | Trait implementations, including the auto traits `Send`, `Sync`, `Unpin`, `UnwindSafe` and `RefUnwindSafe` | `type` (the implementing type), `supertypes` (the trait), `typeParameters` | `synthetic`, `where` |
| `macro`, `re-export` | Exported macros; a second path to an item, or a re-export of a crate that isn't expanded | `source` | — |

IDs are public paths: `rust:throttle::Limiter`, methods
`rust:throttle::Limiter::check`, fields `rust:throttle::Config.rate`, variants
`rust:throttle::Decision::Allow` and implementations
`rust:throttle::Limiter: Send`. Types are shown by their item's own name and
generic arguments, so how the source imports them doesn't matter. Blanket
implementations, compiler-internal marker traits and `#[doc(hidden)]` items are
excluded. The extraction declares `metadata.ecosystem: "rust"`.

A glob re-export of another crate (`pub use inner::*`,
`pub use inner::module::*`), and a named re-export of a crate in the same
workspace (`pub use sibling::{serve, Limiter};`), is expanded as rustdoc's HTML
shows it: rustdoc JSON keeps it as a `use` of an item outside the crate, so the
extractor finds the crate's package with `cargo metadata` and documents it with
`cargo rustdoc` in the same target directory, reusing what's already compiled. A
workspace member gets the features `cargo metadata` resolves for it; Cargo
unifies them itself for any other package. A named re-export of a crate that
isn't a workspace member (a registry crate) stays a `re-export` entity, unless a
glob re-export documents that crate anyway; the full dependency graph is only
read when a glob re-export, or a named one of a workspace member's library,
needs it. Expanded items are identified by the facade's paths
(`rust:facade::Command`), with the item's whole declaration, members and
implementations, and an item that is both glob- and explicitly re-exported is
emitted once. Each item another crate's document brings has a `reexportedFrom`
attribute in `data.attributes`: the first public path its own crate exports it
at, with each module's names resolved as Rust does (`sibling::Limiter`, not the
private module that defines it), so moving an item into a sibling crate the
facade re-exports it from compares as that one attribute changing. Glob imports
resolve as in Rust: a name the module declares or imports by name hides the
glob's items of that name in the same namespace, and a name two glob imports
bring for different items is ambiguous. An ambiguous name, or a glob item that a
module's own item in another namespace would share an ID with, is left out with
a `metadata.limitations` entry. Crates reached that way can re-export further
crates, up to eight in all, each linked to the package `cargo metadata` resolves
for the crate that names it (rustdoc names the crate that defines an item, so
one re-exported through another crate is found among the packages its normal
dependencies reach); two dependencies with one crate name can't be told apart. A
crate that isn't a Cargo package (`std`), can't be documented or is past the
limit leaves a `re-export` entity (`rust:<module>::*` for a glob) and a
`metadata.limitations` entry, as does any glob re-export of another crate in an
imported `rustdocJson`. `tests/fixtures/glob-reexport` is a facade over a
builder crate, and `tests/fixtures/named-reexport` a facade before and after its
`serve` module's items move into a sibling crate it re-exports them from by
name; the native tests below extract both.

`tests/fixtures/compatibility` holds a before and after crate whose every change
the native test classifies:

```sh
PROJECTIONS_NATIVE_RUST=1 PROJECTIONS_RUST_NIGHTLY=nightly-2026-09-17 \
  cargo test -p projections-cli --test native_tools native_rust
```

When cargo-semver-checks is installed, the same test runs it on the pair and
checks that every change it reports is breaking here too; Projections never
installs it.
