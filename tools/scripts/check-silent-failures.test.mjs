import assert from 'node:assert/strict'
import test from 'node:test'
import {check, findings, read} from './check-silent-failures.mjs'

test('a failure turned into undefined is found, in either form', () => {
  assert.deepEqual(findings('const file = await readFile(path).catch(() => undefined)'), [1])
  assert.deepEqual(findings('try {\n  return JSON.parse(text)\n} catch {\n  return undefined\n}\n'), [3])
  assert.deepEqual(findings('try {\n  x()\n} catch (error) { return undefined; }'), [3])
  // A failure that is kept, or reported, isn't.
  assert.deepEqual(findings('request().catch((error: unknown) => unreachable(error))'), [])
  assert.deepEqual(findings('try {\n  x()\n} catch (error) {\n  return {failed: String(error)}\n}'), [])
  assert.deepEqual(findings('promise.catch(noop)'), [])
})

test('tests, fixtures and generated output are not read', () => {
  assert.equal(read('packages/integrations/vscode/src/refs.ts'), true)
  assert.equal(read('tools/cli/src/lib/repo.ts'), true)
  for (const path of [
    'packages/host/core/test/frame.test.mjs',
    'packages/host/core/browser/embed.spec.ts',
    'packages/cli/fixtures/a.ts',
    'packages/host/core/dist/index.js',
    'packages/cli/src/main.rs',
  ]) {
    assert.equal(read(path), false, path)
  }
})

test('an entry allows its count in its file, needs a reason, and fails once it allows more than there are', () => {
  const files = [
    ['a.ts', 'a().catch(() => undefined)\nb().catch(() => undefined)'],
    ['b.ts', 'c().catch(() => undefined)'],
  ]
  const exact = [{path: 'a.ts', count: 2, reason: 'probes'}]
  assert.deepEqual(check(files, exact), {violations: [{path: 'b.ts', lines: [1], allowed: 0}], stale: []})
  const fewer = [{path: 'a.ts', count: 1, reason: 'probes'}]
  assert.deepEqual(check(files, fewer).violations[0], {path: 'a.ts', lines: [1, 2], allowed: 1})
  const more = [{path: 'b.ts', count: 2, reason: 'probes'}]
  assert.deepEqual(check(files, more).stale, more)
  assert.throws(() => check(files, [{path: 'a.ts', count: 2}]), /needs a path, a count and a reason/u)
})
