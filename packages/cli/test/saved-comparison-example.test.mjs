import assert from 'node:assert/strict'
import {cp, mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {executionEnvironment, runBounded} from './process.mjs'

// examples/saved-comparison compares two saved extractions with the CLI alone, outside any repository. This runs its
// README's command as written, in a copy of the example, so the example and its documents can't go stale unnoticed.

const example = fileURLToPath(new URL('../../../examples/saved-comparison/', import.meta.url))
const executable = fileURLToPath(new URL(`../dist/projections${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url))
const cli = (cwd, args) =>
  runBounded(executable, args, {label: 'Projections CLI', cwd, env: executionEnvironment(process.env), timeoutMs: 120_000})

/** The arguments of the README's first command, with its line continuations joined. */
async function readmeCommand() {
  const readme = await readFile(path.join(example, 'README.md'), 'utf8')
  const block = readme.match(/^\x60{3}sh\n([\s\S]+?)^\x60{3}$/mu)
  assert.ok(block, 'the README shows the command in a sh block')
  const [command, ...args] = block[1].replaceAll('\\\n', ' ').trim().split(/\s+/u)
  assert.equal(command, 'projections')
  return args
}

test('the saved comparison example compares its two saved extractions and presents the comparison', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'projections-saved-comparison-'))
  t.after(() => rm(directory, {recursive: true, force: true}))
  for (const name of ['before.json', 'after.json']) {
    await cp(path.join(example, name), path.join(directory, name))
    assert.deepEqual(JSON.parse((await cli(directory, ['validate', name, '--json'])).stdout), {
      valid: true,
      format: 'projections.extraction',
    })
  }

  const args = await readmeCommand()
  assert.deepEqual(args.slice(0, 4), ['compare', '--before-extraction', 'before.json', '--after-extraction'])
  await cli(directory, args)

  const saved = JSON.parse(await readFile(path.join(directory, 'comparison.json'), 'utf8'))
  assert.equal(saved.format, 'projections.comparison')
  assert.deepEqual(
    saved.comparison.changes.map(change => change.status),
    ['added', 'added'],
  )
  assert.deepEqual(JSON.parse((await cli(directory, ['validate', 'comparison.json', '--json'])).stdout), {
    valid: true,
    format: 'projections.comparison',
  })
  const page = await readFile(path.join(directory, 'comparison.html'), 'utf8')
  assert.match(page, /<script type="application\/json" id="projections-export">/u)

  const {stdout} = await cli(directory, ['show', '--from', 'comparison.json'])
  assert.match(stdout, /Added entity queue \[service:queue\]/u)
  assert.match(stdout, /Added relationship api \[service:api\] depends-on queue \[service:queue\]/u)
})
