// `projections compare --html`: one file that presents a comparison with its real renderer and full interaction,
// opened from disk with every network request refused, as someone the file was sent to would open it.
import {test, expect, type Request} from '@playwright/test'
import {execFileSync, spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {gunzipSync} from 'node:zlib'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const cli = process.env.PROJECTIONS_CLI ?? 'projections'
const fixtures = resolve(import.meta.dirname, '../../renderers/graph/fixtures')
let root: string
let page: string
let stderr: string

test.beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'projections-html-export-'))
  // A repository that defines the projection with a built-in renderer; the comparison is of two saved extractions,
  // so nothing runs.
  const repository = join(root, 'repo')
  mkdirSync(join(repository, '.github/projections/deps'), {recursive: true})
  writeFileSync(
    join(repository, '.github/projections/deps/projection.json'),
    JSON.stringify({id: 'deps', title: 'Dependencies', extractor: {command: ['node', 'extract.mjs']}, renderer: 'dependencies'}),
  )
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Export', '-c', 'user.email=export@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
      cwd: repository,
      stdio: 'pipe',
    })
  git('init', '-q', '--initial-branch=main')
  git('commit', '-q', '--allow-empty', '-m', 'Start')
  page = join(root, 'change.html')
  const compared = spawnSync(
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
      '--html',
      page,
    ],
    {cwd: repository, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024},
  )
  if (compared.status !== 0) throw new Error(`projections compare --html failed: ${compared.stderr}`)
  stderr = compared.stderr
  // The JSON document still comes on stdout.
  expect(JSON.parse(compared.stdout)).toMatchObject({format: 'projections.comparison'})
})

test.afterAll(() => {
  rmSync(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 200})
})

test('an exported comparison opens from disk with no network, and hovers, selects and plays', async ({context}) => {
  // Says where it wrote the page, and how large it is.
  expect(stderr).toContain(`Wrote ${page} (`)
  const html = readFileSync(page, 'utf8')
  expect(html).toContain('<title>Dependencies · Comparison</title>')
  // It carries the licenses of everything it bundles: Projections' own in the open, the rest gzipped beside it.
  expect(html).toMatch(/^<!doctype html>\n<!--\nMade with Projections [^\n]*\n[\s\S]*MIT License[\s\S]*?-->/u)
  const notices = /<script type="application\/gzip" id="projections-notices">([^<]+)<\/script>/u.exec(html)?.[1]
  expect(gunzipSync(Buffer.from(notices ?? '', 'base64')).toString('utf8')).toContain('===== react ')
  // Every request that isn't the file itself fails, so the page works only if it needs nothing else.
  const fetched: string[] = []
  const record = (request: Request) => {
    if (!/^(?:file|data|blob|about):/u.test(request.url())) fetched.push(request.url())
  }
  context.on('request', record)
  await context.route(/^https?:/u, route => route.abort('blockedbyclient'))
  await context.setOffline(true)
  const tab = await context.newPage()
  const errors: string[] = []
  tab.on('pageerror', error => errors.push(error.message))
  await tab.goto(pathToFileURL(page).href)

  // The real renderer draws the comparison in its sandboxed frame.
  const frames = tab.locator('iframe.ph-frame')
  await expect(frames.first()).toHaveAttribute('sandbox', 'allow-scripts', {timeout: 30_000})
  const frame = frames.first().contentFrame()
  const packages = frame.locator('[data-entity-id^="package:"]')
  await expect(packages.first()).toBeVisible({timeout: 30_000})

  // The scope switch shows everything, then the changes again.
  const scope = tab.getByRole('radiogroup', {name: 'Scope'})
  await scope.getByRole('radio', {name: /^All/u}).click()
  await expect(scope.getByRole('radio', {name: /^All/u})).toBeChecked()

  // Hovering an item rings it, and clicking selects it.
  const item = packages.first()
  await item.hover()
  await expect(item).toHaveAttribute('data-projections-hovered', /.*/u)
  await item.click()
  await expect(item).toHaveAttribute('aria-pressed', 'true')

  // Animated, the transition's slider moves the renderer's frame: Home draws the before revision.
  await tab.getByRole('radiogroup', {name: 'Comparison mode'}).first().getByRole('radio', {name: 'Animated', exact: true}).click()
  await expect(tab.locator('.ph[data-rendered-progress="1"]')).toBeVisible({timeout: 15_000})
  await expect(async () => {
    await tab.getByRole('group', {name: 'Comparison playback'}).getByRole('slider', {name: 'Transition'}).press('Home')
    await expect(tab.locator('.ph[data-progress="0"][data-rendered-progress="0"]')).toBeVisible({timeout: 2000})
  }).toPass()

  expect(fetched).toEqual([])
  expect(errors).toEqual([])
})
