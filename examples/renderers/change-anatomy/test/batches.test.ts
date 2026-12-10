import assert from 'node:assert/strict'
import test from 'node:test'
import {batchesOf, classificationsOf, unchangedOf, type Row} from '../src/batches.ts'

const entity = (id: string, label: string, file: string) => ({id, kind: 'function', label, data: {file}})

const metadata = {
  changeAnatomy: {
    version: 0,
    unchanged: 7,
    changes: {
      'b.ts#current': {category: 'renamed', renames: ['loadUser → loadAccount'], site: 'references'},
      'a.ts#loadAccount': {category: 'renamed', renames: ['loadUser → loadAccount'], site: 'declaration'},
      'a.ts#touch': {category: 'renamed', renames: ['userId → accountId'], site: 'references'},
      'c.ts#audit': {category: 'moved', renames: [], site: 'declaration'},
      'c.ts#log': {category: 'moved', renames: [], site: 'declaration'},
      'a.ts#greet': {category: 'body', renames: [], site: 'references'},
      'a.ts#odd': {category: 'something-else', renames: [], site: 'references'},
    },
  },
}

const rows: Row[] = [
  {id: 'a.ts#greet', before: entity('a.ts#greet', 'greet', 'a.ts'), after: entity('a.ts#greet', 'greet', 'a.ts')},
  {id: 'a.ts#loadAccount', before: entity('a.ts#loadUser', 'loadUser', 'a.ts'), after: entity('a.ts#loadAccount', 'loadAccount', 'a.ts')},
  {id: 'a.ts#touch', before: entity('a.ts#touch', 'touch', 'a.ts'), after: entity('a.ts#touch', 'touch', 'a.ts')},
  {id: 'b.ts#current', before: entity('b.ts#current', 'current', 'b.ts'), after: entity('b.ts#current', 'current', 'b.ts')},
  {id: 'c.ts#audit', before: entity('a.ts#audit', 'audit', 'a.ts'), after: entity('c.ts#audit', 'audit', 'c.ts')},
  {id: 'c.ts#log', before: entity('a.ts#log', 'log', 'a.ts'), after: entity('c.ts#log', 'log', 'c.ts')},
  {id: 'a.ts#unchanged', before: entity('a.ts#unchanged', 'unchanged', 'a.ts'), after: entity('a.ts#unchanged', 'unchanged', 'a.ts')},
]

test('real edits come first, then renames clustered by the rename they share and moves by their pair of files', () => {
  const classifications = classificationsOf(metadata)
  assert.ok(classifications)
  // A category the renderer doesn't know is left out, never guessed.
  assert.equal(classifications.has('a.ts#odd'), false)
  const batches = batchesOf(rows, classifications)
  assert.deepEqual(
    batches.map(batch => [batch.category, batch.sites.map(site => site.id)]),
    [
      ['body', ['a.ts#greet']],
      ['renamed', ['a.ts#loadAccount', 'a.ts#touch', 'b.ts#current']],
      ['moved', ['c.ts#audit', 'c.ts#log']],
    ],
  )
  const [, renamed, moved] = batches
  assert.deepEqual(
    renamed?.clusters.map(cluster => [cluster.from, cluster.to, cluster.sites.length]),
    [
      ['loadUser', 'loadAccount', 2],
      ['userId', 'accountId', 1],
    ],
  )
  assert.deepEqual(
    moved?.clusters.map(cluster => [cluster.from, cluster.to, cluster.sites.length]),
    [['a.ts', 'c.ts', 2]],
  )
  assert.equal(batches[0]?.clusters.length, 0)
})

test("a comparison the comparator didn't make has no batches", () => {
  assert.equal(classificationsOf({}), undefined)
  assert.equal(classificationsOf(undefined), undefined)
  assert.equal(unchangedOf(metadata), 7)
})
