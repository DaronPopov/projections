# Compare two saved extractions

`before.json` and `after.json` are two saved extractions of the same projection:
the [polyglot example](../polyglot/README.md)'s `services-node`, extracted with
`projections show <commit> -p services-node --trust --output <file>` before and
after a commit added a `queue` service that `api` depends on. Saved extractions
like these are what the [GitHub Action](../../docs/setup/ci.md) uploads in its
`projections` artifact, one `<id>.json` for each projection.

Comparing and presenting them needs only the CLI: no repository, extractor,
server or network. From this directory, with the CLI on `PATH`:

```sh
projections compare --before-extraction before.json --after-extraction after.json \
  --output comparison.json --html comparison.html
```

It writes two files:

- `comparison.json`, the saved comparison: a few kilobytes that
  `projections validate comparison.json` checks and every command below can
  present again.
- `comparison.html`, one self-contained page that presents the comparison with
  its real renderer, interactively, from `file://` or any static file server. It
  holds the viewer, the engine and the renderers as well as the comparison, so
  it is several megabytes, however small the comparison is.

To present the saved comparison again later:

```sh
projections show --from comparison.json                    # the changes as text: an added service and dependency
projections show --from comparison.json --html page.html   # another self-contained page
projections show --from comparison.json --png preview.png  # an image, drawn in Chrome, Chromium or Edge
projections view --document comparison.json --open         # the viewer, on loopback, for a person on this machine
```

`--png` and `--frames` need a browser (see `projections doctor`). The
`projections view` server listens on loopback only, for the person at this
machine; it is not a server to host for others. To share an interactive view,
publish the `--html` page. The
[embedding guide](../../docs/guides/embedding.md#viewing-saved-documents-outside-the-cli)
lists every way to present saved documents and what isn't supported yet.
