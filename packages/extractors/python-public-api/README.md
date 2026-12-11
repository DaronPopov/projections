---
description: "A Python package's public API, parsed with ast without importing it (python-public-api)"
---

# Python public API — `python-public-api`

The public modules and declarations of the packages a Python project publishes,
read statically: `pyproject.toml` says which packages, and Python's own `ast`
parses their modules without importing them. The user guide is
[its page](../../../docs/builtins/extractors/python-public-api.md).

```json
{
  "extractor": "python-public-api",
  "renderer": "api",
  "inputs": { "root": "sdk/python", "packages": ["acme"] }
}
```

<!-- prettier-ignore -->
| Input | Meaning |
|---|---|
| `root` | The project's directory, holding `pyproject.toml`; default the repository root |
| `packages` | Import names of the packages to read (`acme`, `acme.client`); default those `pyproject.toml` publishes |
| `python` | The interpreter that parses; default the first of `python3`, `python` and `py -3` that runs the helper. Named on `PATH` (`python3.12`) or by absolute path. One inside the repository (`.venv/bin/python`) never runs, as the repository controls it: named it is refused, on `PATH` passed over (`src/interpreter.rs`) |

## Parts

- `src/layout.rs` finds the packages from `pyproject.toml`, each rule a named
  function: `inputs.packages`, the build backend's configuration
  (`declared_by_backend`), the `[project]` name's import name
  (`named_after_project`), then every package in `src/` (`packages_in_src`).
  `projections explore` calls the same rules through the catalog's `candidacy`
  to tell a library from an application.
- `src/modules.rs` lists a package's modules: every `.py` and `.pyi` whose path
  is a dotted identifier, a stub standing in for its module, outside the
  subpackages setuptools doesn't ship.
- `src/interpreter.rs` resolves the interpreter through `PATH` and links, and
  refuses or passes over one inside the repository.
- `src/requires.rs` reads the Python the project requires (`requires-python`,
  else Poetry's `python`, `setup.cfg` or `setup.py`'s `python_requires`) and
  tells whether an interpreter is older than its lowest bound. A parse failure
  names it, and `projections explore` and `doctor` call it through the catalog's
  `candidacy` to report the interpreter to install as a need.
- `src/lib.rs` reads the modules through the Context (so the runner can serve
  them from Git objects, `access: files`) and sends them to the helper on stdin.
- `helper/python_public_api.py` parses them with `ast` and writes the `api/v0`
  model. It imports only `ast`, `json` and `sys`, and runs isolated
  (`python -I -S -B`) from its own directory, so nothing of the examined
  repository, its environment or its `site` runs. Its rules are named functions
  with docstrings: `public_modules`, `public_names`, `is_reexport`, `resolve`,
  `canonical_path`, `dataclass_fields`, `hidden_bases` and the rest; its
  constants are at its top.

The helper is embedded in the released executable as
`helpers/python-public-api/` and works with Python 3.9 or newer. `ast.unparse`
normalizes annotations and defaults, so the extraction is the same whatever the
source's formatting, and the same with every Python from 3.9 (the tests' golden
files hold on Python 3.9 and 3.14 alike).

## Contract facts

Each declaration carries `data.contract`, its
[language-neutral contract facts](../../../docs/reference/schemas/api.md#contract):
its `declaration` and Python's `term` (`function`, `async method`, `property`,
`cached_property`, `class variable`, `instance attribute`, `enum`, `protocol`,
`TypedDict`, `NamedTuple`, `TypeVar`, …), every overload's `signatures` (without
`self` or `cls`), `static` for a `staticmethod` or `classmethod`, `abstract` for
an `abstractmethod`, `readonly` for constants, read-only properties and frozen
dataclass fields, `optional` for a `TypedDict`'s optional keys, `supertypes`
from a class's bases and `attributes` from its decorators. Python's own facts
are in `native`: `parameterKinds` (each overload's parameters' kinds), `binding`
(`staticmethod` or `classmethod`), `paths` (every public path of a re-exported
declaration), `inheritedFrom` (a member shown from a private base) and
`generated: "dataclass"` on a dataclass's generated `__init__`.

## Tests

`tests/fixtures/ledgerkit/{v1,v2}` is a src-layout package (Hatch, named after
its project) two releases apart: re-exports from a private module, a star
import, `__all__` in a submodule, overloads, a frozen dataclass with `KW_ONLY`
and `field(...)`, properties with and without a setter, class and static
methods, an async method, an enum, a `TypedDict`, a private base's inherited
members and a test package inside it. `tests/fixtures/tinyconf` is a flat layout
(setuptools) with `__all__ += submodule.__all__`, positional-only and
keyword-only parameters, a `Protocol`, `NamedTuple`s, `Final`, a `TypeVar`, a
`TYPE_CHECKING` import from a private vendored module, and files outside the
package. The api renderer's Python scenario
(`packages/renderers/api/fixtures/python-{before,after}.json`) is `ledgerkit`'s
extraction, and `tests/fixtures/tinyconf.expected.json` `tinyconf`'s; the unit
tests run the helper with this machine's Python and compare them. Regenerate
them with
`PROJECTIONS_UPDATE_GOLDEN=1 cargo test -p projections-extractor-python-public-api`.
