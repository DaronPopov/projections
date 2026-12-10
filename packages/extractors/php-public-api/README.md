---
description: "A Composer package's public API, read statically without running PHP (php-public-api)"
---

# PHP public API — `php-public-api`

The public namespaces and declarations of a Composer package, read statically:
`composer.json`'s `autoload` says which files, and a tokenizer and declaration
parser written in Rust read them without PHP. The user guide is
[its page](../../../docs/builtins/extractors/php-public-api.md).

```json
{
  "extractor": "php-public-api",
  "renderer": "api",
  "inputs": { "root": "packages/billing", "namespaces": ["Acme\\Billing"] }
}
```

<!-- prettier-ignore -->
| Input | Meaning |
|---|---|
| `root` | The package's directory, holding `composer.json`; default the repository root |
| `namespaces` | Namespaces to read (`Acme\\Ledger`), each with the namespaces inside it; default every namespace the package autoloads |

## Parts

- `src/composer.rs` reads `composer.json`: the directories and files its
  `autoload` names (`psr-4`, `psr-0`, `classmap`, `files`), less
  `exclude-from-classmap`, `autoload-dev`'s paths and directories that ship no
  code (`vendor`, `tests`, `Tests`, `test`, `node_modules`, hidden ones), as
  `sources`; and whether the package is a library (`classify`).
  `projections explore` calls the same rules through the catalog's `candidacy`
  to tell a library from an application.
- `src/lex.rs` splits a file into tokens: inline HTML skipped, comments dropped
  but the doc comment before a token kept on it, strings, heredocs and nowdocs
  whole, qualified names as one token.
- `src/parse.rs` reads a file's declarations from its tokens: namespaces
  (`namespace A;` and braced), classes, interfaces, traits and enums with their
  members, functions and namespace constants, including those inside a control
  block (`if (! function_exists('collect')) { … }`). Bodies are skipped
  balanced, unread. `src/parse/statements.rs` reads a file's statements,
  `src/parse/members.rs` a class's body, `src/parse/signatures.rs` modifiers,
  parameters, return types and property hooks, and `src/parse/model.rs` holds
  what they read.
- `src/print.rs` writes a run of tokens (a type, a default, a value, an
  attribute) as normalized text, so reformatting changes nothing.
- `src/emit.rs` decides what is public and writes the `api/v0` entities:
  `src/emit/classes.rs` a class and which of its members are API (`reachable`),
  `src/emit/members.rs` each member, and `src/emit/text.rs` signatures, contract
  facts and deprecation.
- `src/lib.rs` reads the files through the Context (so the runner can serve them
  from Git objects, `access: files`) and reports a file it can't read as
  unresolved.

## Contract facts

Each declaration carries `data.contract`, its
[language-neutral contract facts](../../../docs/reference/schemas/api.md#contract):
its `declaration` and PHP's `term` (`namespace`, `class`, `interface`, `trait`,
`enum`, `case`, `method`, `property`, `class constant`, `constant`, `function`),
`signatures` (each parameter's type, default, `variadic` and `passing: ref` for
`&`), `static`, `abstract` (abstract classes and methods, and every interface
method), `sealed` (`final` classes, methods and constants, and enums),
`readonly` (readonly properties, a readonly class's properties, constants and
cases), a property's `access` (`private(set)` and readonly leave out `write`),
`type`, `value`, an enum's `underlying` backing type, `supertypes` from
`extends` and `implements`, and `attributes`, each PHP attribute as written
(`#[\Deprecated('Use post() instead', since: '2.0')]`). PHP's own facts are in
`native`: `traits` (the traits a class uses), `readonly` (a readonly class),
`promoted` (a property promoted from a constructor parameter) and `api` (a
PHPDoc `@api` tag). A deprecated declaration (`@deprecated` or `#[\Deprecated]`)
also has `data.deprecated`, why in words (the tag's text, else the attribute's
message, else `yes`), which the api renderer draws in its UI font rather than as
code.

## Tests

`tests/fixtures/ledgerkit/{v1,v2}` is a PSR-4 library two releases apart, with
`autoload.files` helpers in braced namespaces and a `function_exists` guard, an
`@api` class using a trait, promoted constructor properties, a final readonly
class, a backed enum, interfaces, an abstract class, an `@internal` class and
method, private members, a typed constant, asymmetric visibility, a DNF type, a
long constant value and an `autoload-dev` test suite. v2 makes breaking changes
(a required parameter, a nullable return, a removed method, an interface method)
and compatible ones (an optional parameter, a method, an enum case, a class, a
deprecation). `tests/fixtures/broken` has a file that can't be read. The api
renderer's PHP scenario
(`packages/renderers/api/fixtures/php-{before,after}.json`) is `ledgerkit`'s
extraction; the unit tests compare it. Regenerate it with
`PROJECTIONS_UPDATE_GOLDEN=1 cargo test -p projections-extractor-php-public-api`.
