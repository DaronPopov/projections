# Changelog fragments

Every pull request that users would notice adds a fragment here instead of
editing [`CHANGELOG.md`](../CHANGELOG.md). Editing `CHANGELOG.md` directly
caused merge conflicts across pull requests; separate files avoid them. When you
cut a release, `npm run tools -- version <version>` assembles the fragments into
that version's section of `CHANGELOG.md` and deletes them (see
[Releasing](../docs/maintainers/releasing.md#release-notes)).

A pull request that users won't notice (for example, CI, tests or internal
tooling) adds no fragment and carries the `no changelog` label instead.

## A fragment

Name the file after the pull request number (`271.md`). If you don't have a
number yet, use a short lowercase slug (`chip-category-dot.md`) and keep it. Put
the section in front matter, then add one or more list items:

```md
---
section: fixes
---

- **`Chip` marks its category dot as a category colour** (#271). `Chip` didn't set `data-projections-category` on its dot, so the palette check failed renderers that passed a category.
```

Write each item on a single line, however long, because GitHub can render a hard
line break in release notes as a visible line break. Write links relative to the
repository root (`docs/guide.md`), as `CHANGELOG.md` sees them. Links to a
heading (`#behaviour-changes-in-032`) are checked once the release assembles the
notes. Indent two spaces to nest an item under the previous one. Lead with what
changed in bold, cite the pull request as `(#271)`, then explain what someone
upgrading needs to know. For a change that spans sections, such as a behaviour
change that is also a fix, use one fragment per section (`271.md` and
`271-behaviour-changes.md`).

## Sections

The release notes list sections in this order:

| `section`           | Heading                           | For                                                                                                       |
| ------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `intro`             | (none)                            | Opening paragraphs under the version heading, usually written at release time                             |
| `security`          | Security in _version_             | Security fixes and what users need to do                                                                  |
| `behaviour-changes` | Behaviour changes in _version_    | Anything that might make a passing check, command or workflow fail or act differently, and what to adjust |
| `renderer-authors`  | For renderer authors in _version_ | Required or optional changes for custom renderers using `@githubnext/projections`                         |
| `highlights`        | Highlights                        | The release's biggest features                                                                            |
| `built-ins`         | New built-ins                     | New built-in extractors, renderers, comparators and themes                                                |
| `viewer`            | Viewer and hosts                  | The viewer, the Inspector, VS Code and the Copilot canvas                                                 |
| `renderers`         | Renderers                         | Changes to how the built-in renderers draw                                                                |
| `kit`               | Renderer kit and SDK              | Additions to the renderer kit and SDK                                                                     |
| `authoring`         | Authoring                         | Commands, agent guidance and docs for writing projections                                                 |
| `platform`          | Platform                          | Operating systems, installs and toolchains                                                                |
| `fixes`             | Fixes                             | Bug fixes                                                                                                 |

Within a section, entries follow fragment name order: pull request numbers
first, then slugs. The headings for `security`, `behaviour-changes` and
`renderer-authors` include the version so a release's intro can link to them
without colliding with an older release's anchor. When `renderer-authors` has
entries, the release notes for a version include a line telling renderer authors
which package tarball to upgrade to: the release being cut, a prerelease's own
included.

## Checking

`npm run tools -- changelog` checks every fragment and previews the assembled
release notes; pass a version (`npm run tools -- changelog 0.3.2`) to preview
them for that release. `tools check` runs the same check as its `changelog`
gate. On pull requests, the Changelog workflow requires a fragment or the
`no changelog` label.
