// A saved comparison in the agent viewer (`projections view --document`): the page presents it with the real renderer
// and full interaction, though no repository is there and nothing is extracted, and names no files.
import {test, expect} from '@playwright/test'
import {execFileSync, spawn, type ChildProcess} from 'node:child_process'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {controlHeaders} from './viewer-control.js'

const cli = process.env.PROJECTIONS_CLI ?? 'projections'
const fixtures = resolve(import.meta.dirname, '../../renderers/graph/fixtures')
let root: string
let viewer: ChildProcess
let url: string

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'projections-viewer-documents-'))
  // A repository that defines the projection; its comparison is of two saved extractions, so nothing runs. It is
  // removed once compared.
  const repository = join(root, 'repo')
  mkdirSync(join(repository, '.github/projections'), {recursive: true})
  writeFileSync(
    join(repository, '.github/projections/deps.json'),
    JSON.stringify({id: 'deps', title: 'Dependencies', extractor: {command: ['node', 'extract.mjs']}, renderer: 'dependencies'}),
  )
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Viewer', '-c', 'user.email=viewer@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
      cwd: repository,
      stdio: 'pipe',
    })
  git('init', '-q', '--initial-branch=main')
  git('commit', '-q', '--allow-empty', '-m', 'Start')
  // A trial's run folder: its documents, outside any repository.
  const run = join(root, 'run')
  mkdirSync(join(run, 'documents'), {recursive: true})
  const saved = execFileSync(
    cli,
    [
      'compare',
      '--before-extraction',
      join(fixtures, 'npm-workspace-v1.json'),
      '--after-extraction',
      join(fixtures, 'npm-workspace-v2.json'),
      '-p',
      'deps',
      '--json',
    ],
    {cwd: repository, maxBuffer: 64 * 1024 * 1024},
  )
  writeFileSync(join(run, 'documents/deps.json'), saved)
  rmSync(repository, {recursive: true, force: true})
  viewer = spawn(cli, ['view', '--document', 'documents/deps.json', '--mode', 'animated'], {
    cwd: run,
    env: {...process.env, PROJECTIONS_CACHE_DIR: join(root, 'cache')},
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const output = viewer.stdout
  if (!output) throw new Error('projections view has no output')
  url = await new Promise<string>((done, fail) => {
    viewer.once('exit', code => fail(new Error(`projections view exited with ${code}`)))
    createInterface({input: output}).once('line', done)
  })
})

test.afterAll(async () => {
  const running = viewer as ChildProcess | undefined
  if (running?.exitCode === null && running.signalCode === null) {
    const exited = new Promise(done => {
      running.once('exit', done)
    })
    running.kill()
    await exited
  }
  rmSync(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 200})
})

interface ViewerState {
  page?: {view?: {status?: string}; selection?: string; mode?: string}
}
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
/** The viewer's state, as the control API reports it. */
async function state(): Promise<ViewerState> {
  const value: unknown = await (await fetch(new URL('control/state', url), {headers: controlHeaders(join(root, 'cache'))})).json()
  if (!isObject(value)) throw new Error('control/state answered no object')
  return value
}

test('a saved comparison plays, selects and discloses its details as a live one does', async ({page}) => {
  await page.goto(url)
  await expect(page.locator('.pi-viewer-header')).toContainText('Dependencies')
  await expect(page.locator('.pi-viewer-compared')).toHaveAttribute('aria-label', 'Saved comparison')
  await expect.poll(async () => (await state()).page?.view?.status, {timeout: 30_000}).toBe('ok')
  const frame = page.locator('.ph iframe').first().contentFrame()

  // The agent's mode applies, as to a live comparison.
  await expect.poll(async () => (await state()).page?.mode, {timeout: 15_000}).toBe('animated')

  // Progressive disclosure: a summary of transitive packages expands in place. The Changes scope lays out only the
  // changes and the paths that pull them in, which here leaves nothing to summarize, so the whole graph is chosen, as
  // a reader would.
  await page.getByRole('radiogroup', {name: 'Scope'}).getByRole('radio', {name: /^All/u}).click()
  await expect(page.getByRole('radiogroup', {name: 'Scope'}).getByRole('radio', {name: /^All/u})).toBeChecked()
  const first = frame.locator('[data-graph-synthetic^="transitive:"]').first()
  await expect(first).toHaveAttribute('aria-expanded', 'false', {timeout: 15_000})
  // Pinned by its ID: the packages it reveals bring summaries of their own, which may come before it.
  const summary = frame.locator(`[data-graph-synthetic="${await first.getAttribute('data-graph-synthetic')}"]`)
  const packages = frame.locator('[data-entity-id^="package:"]')
  const shown = await packages.count()
  await summary.click()
  await expect(summary).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => packages.count()).toBeGreaterThan(shown)

  // Selecting an item reports it, as for any view.
  const item = packages.first()
  const id = await item.getAttribute('data-entity-id')
  await item.click()
  await expect.poll(async () => (await state()).page?.selection, {timeout: 10_000}).toBe(id)

  // The agent reads that it is a document; the page names no files.
  const current: unknown = await (
    await fetch(new URL('control/tool/current_view', url), {method: 'POST', headers: controlHeaders(join(root, 'cache')), body: '{}'})
  ).json()
  expect(JSON.stringify(current)).toContain('Document:')
  const text = await page.evaluate(() => document.body.innerText)
  expect(text).not.toContain('deps.json')
  expect(text).not.toContain(root)
})
