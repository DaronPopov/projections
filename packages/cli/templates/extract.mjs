// Extractor for the "{{id}}" projection.
//
// Projections runs this program and reads one extraction from it: the entities
// and relationships that matter in this codebase, as data.
// `projections help authoring` explains the whole loop.
//
// The starter describes each top-level directory and how many files it holds.
// Replace it with the facts this projection is about.
//
// Rules: read the examined revision only through request.root, never the
// network or the clock, so the same revision always gives the same extraction.
// Give items IDs that stay stable when unrelated things change
// ("route:GET /orders", not a list position).
//
// request.root is this projection's project (the directory holding its
// definition) in the examined revision. The definition's paths and inputs are
// relative to it; so are evidence paths.
//
// Projections provides @githubnext/projections/extractor to an extractor it
// runs with `node`: there is nothing to install.
import {request, result} from '@githubnext/projections/extractor'

// request.files() lists the revision's files, in place as Git does (leaving out
// ignored files such as installed dependencies) and in a copy of another commit.
const counts = new Map()
for (const file of request.files()) {
  const [directory, ...rest] = file.split('/')
  if (rest.length > 0 && !directory.startsWith('.')) counts.set(directory, (counts.get(directory) ?? 0) + 1)
}

const entities = {}
for (const [name, files] of counts) {
  entities[`directory:${name}`] = {
    kind: 'directory',
    label: name,
    data: {files},
    evidence: [{kind: 'file', source: name}],
  }
}

// In the general graph/v0 schema, result()'s default; schema: '...' picks a closer one.
result({entities})
