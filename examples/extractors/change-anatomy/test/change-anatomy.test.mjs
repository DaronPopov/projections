import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import ts from 'typescript'
import {declarationsOf} from '../anatomy.mjs'

const here = import.meta.dirname
const preload = path.join(here, '../../../../packages/cli/node/register.cjs')
/** A working checkout with `typescript` installed: the samples' workspace. */
const checkout = path.join(here, '../..')

/** The one declaration named `name` in `text`. */
function only(text, name = 'f', file = 'a.ts') {
  const found = declarationsOf(ts, file, text).filter(declaration => declaration.qualified === name)
  assert.equal(found.length, 1, `one ${name} in ${text}`)
  return found[0].data
}

test('renaming parameters and locals keeps the body fingerprint; only the signature and its names change', () => {
  const before = only('function f(userId: string) { const row = find(userId); return row ?? userId }')
  const after = only('function f(accountId: string) { const found = find(accountId); return found ?? accountId }')
  assert.equal(after.body, before.body)
  assert.equal(after.loose, before.loose)
  assert.equal(after.shape, before.shape)
  assert.notEqual(after.signature, before.signature)
  assert.deepEqual(
    [before.locals, after.locals],
    [
      ['userId', 'row'],
      ['accountId', 'found'],
    ],
  )
})

test('comments and formatting never change a fingerprint', () => {
  const before = only('function f(a: number) { return a + 1 }')
  const after = only('function f(\n  a: number, // the input\n) {\n  /* add one */\n  return a + 1\n}')
  assert.deepEqual(after, before)
})

test('a changed literal is a real change, in both fingerprints', () => {
  const before = only("function f() { return 'Hello ' + name }")
  const after = only("function f() { return 'Hi ' + name }")
  assert.notEqual(after.body, before.body)
  assert.notEqual(after.loose, before.loose)
})

test('a renamed reference changes the body but not the loose fingerprint, and its names line up', () => {
  const before = only('function f(id: string) { return loadUser(id).name }')
  const after = only('function f(id: string) { return loadAccount(id).name }')
  assert.notEqual(after.body, before.body)
  assert.equal(after.loose, before.loose)
  assert.deepEqual(
    [before.names, after.names],
    [
      ['loadUser', 'name'],
      ['loadAccount', 'name'],
    ],
  )
})

test("a declaration's own name inside it is a placeholder, so recursion survives a rename", () => {
  const before = only('function count(n: number): number { return n ? count(n - 1) + 1 : 0 }', 'count')
  const after = only('function tally(n: number): number { return n ? tally(n - 1) + 1 : 0 }', 'tally')
  assert.equal(after.body, before.body)
})

test('renaming a local used as a shorthand property changes the object it builds', () => {
  const before = only('function f() { const userId = 1; return {userId} }')
  const after = only('function f() { const accountId = 1; return {accountId} }')
  assert.notEqual(after.body, before.body)
})

test("a class's fingerprints leave out its methods, which are entities of their own", () => {
  const before = declarationsOf(ts, 'a.ts', 'class A extends B { x = 1; run() { return 1 } }')
  const after = declarationsOf(ts, 'a.ts', 'class A extends B { x = 1; run() { return 2 } stop() {} }')
  const data = (list, name) => list.find(declaration => declaration.qualified === name).data
  assert.equal(data(after, 'A').body, data(before, 'A').body)
  assert.notEqual(data(after, 'A.run').body, data(before, 'A.run').body)
  assert.deepEqual(
    after.map(declaration => [declaration.kind, declaration.qualified]),
    [
      ['class', 'A'],
      ['method', 'A.run'],
      ['method', 'A.stop'],
    ],
  )
})

test('function-valued constants, accessors, namespaces and default exports are found; nested functions and overloads are not', () => {
  const found = declarationsOf(
    ts,
    'a.ts',
    [
      'export const handler = (async (c: C) => c.json(1)) as Handler',
      'export default function () { function inner() {} }',
      'function over(a: string): void',
      'function over(a: unknown) {}',
      'namespace N.M { export function g() {} }',
      'class K { get value() { return 1 } set value(v) {} onClick = () => {} }',
    ].join('\n'),
  )
  assert.deepEqual(
    found.map(declaration => `${declaration.kind} ${declaration.qualified}`),
    [
      'arrow handler',
      'function default',
      'function over',
      'function N.M.g',
      'class K',
      'method K.get value',
      'method K.set value',
      'method K.onClick',
    ],
  )
})

/** Runs the extractor as the CLI would, on one side of the fixture change. */
function extract(side) {
  const request = {
    protocolVersion: 0,
    projection: {
      id: 'change-anatomy',
      definition: {id: 'change-anatomy', extractor: {command: ['node', 'extract.mjs']}, renderer: 'change-anatomy'},
    },
    repository: {
      root: path.join(here, 'fixtures', side),
      checkout,
      revision: {kind: 'working-tree', ref: 'WORKTREE', commit: 'fixture', dirty: false},
    },
    capabilities: {trusted: true, network: false},
  }
  const result = spawnSync(process.execPath, ['--require', preload, path.join(here, '../extract.mjs')], {
    input: JSON.stringify(request),
    encoding: 'utf8',
    env: {PATH: process.env.PATH},
  })
  if (result.status !== 0) throw new Error(result.stderr)
  return JSON.parse(result.stdout)
}

test("the comparator's fixtures are this extractor's output for test/fixtures", () => {
  for (const side of ['before', 'after']) {
    const committed = JSON.parse(readFileSync(path.join(here, '../../../comparators/change-anatomy/fixtures', `${side}.json`), 'utf8'))
    assert.deepEqual(extract(side), committed, `${side}: regenerate the comparator fixtures from test/fixtures/${side}`)
  }
})
