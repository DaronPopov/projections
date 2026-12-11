---
applyTo: 'packages/renderers/**,packages/host/**,packages/cli/src/**,packages/integrations/**,docs/agents/**,docs/guides/**,.agents/skills/**'
---

# No text heuristics

When reviewing, flag any change that decides how display text is drawn or
worded by guessing what the text is from its shape: a regex, character class,
casing test, separator split, word count, suffix rule or word list applied to a
label, kind, field name, value or message, whose result picks a font (sans or
monospace), casing (capitalising, lowercasing, splitting camelCase or
snake_case into words), wording (an English plural or singular, "humanized"
names), a break or cut point, a grouping, a colour or an icon. Flag new uses of
`readsAsProse`, `readsAsWords`, `codeIn`, `identifierParts`, `IdentifierText`,
`humanizeKind`, `kindWords`, `pluralWord`, `pluralKind`, `adjectivalKind`,
`sentenceCase`, `entityKindLine` or a new helper like them, and documentation
that recommends them.

Why: extractors, vocabularies and definitions declare meaning, and renderers
apply it. A guess is wrong for someone's data sooner or later (a postcode read
as a number, a name in words set as code, `npm` capitalised), and it's
invisible to the person who declared the data. Ask for the declaration instead
(a label's format or code runs, a kind's `noun`, a field's display name or
format, a control group's `label`) and a fixed, documented default when nothing
is declared: shown as written, in one documented font (raw data keys and labels
in the code font).

Not heuristics: parsing source code or configuration in an extractor or the
Engine; wrapping or truncating text by measured width; comparing or validating
IDs as opaque strings; choosing presentation from a declared field such as
`entity.kind` or a column's `font`; and explicit markup the producer wrote, such
as backtick code spans. Whether a check (such as `code-font`) may classify text
is the maintainer's call: don't flag existing checks, but flag a check's
classifier being imported into rendering code. See the
[invariant](../../AGENTS.md#invariants) and the
[audit](../../docs/design/text-heuristics-audit.md).
