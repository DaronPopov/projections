import {spawnSync} from 'node:child_process'
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {expect, test} from '@playwright/test'
import {cli, inspectorArguments} from '../scripts/inspector.mjs'

/**
 * Same comparison, same PNG, byte for byte: each built-in renderer's first comparison scenario that needs no custom
 * comparator, rendered twice by the CLI (`compare --png`, its default mode and options), each run in its own browser.
 * The CLI draws with Chrome, Chromium or Edge whatever the project, so it runs in one project per platform: desktop
 * Chromium, and on macOS, where CI runs only WebKit, desktop WebKit. On a difference both PNGs are attached.
 *
 * The CLI draws with the Inspector's assets as this workspace last built them, each renderer's bundle included, rather
 * than the copies built into it: a renderer rebuilt alone is the one checked.
 */

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const renderers = fileURLToPath(new URL('../../', import.meta.url))
const cases = readdirSync(renderers, {withFileTypes: true})
  .filter(entry => entry.isDirectory() && existsSync(join(renderers, entry.name, 'scenarios.json')))
  .map(entry => entry.name)
  .toSorted()
  .flatMap(directory => {
    const document: unknown = JSON.parse(readFileSync(join(renderers, directory, 'scenarios.json'), 'utf8'))
    if (!isRecord(document) || !Array.isArray(document.scenarios)) return []
    const scenario = document.scenarios
      .filter(isRecord)
      .find(item => item.before !== undefined && item.after !== undefined && item.comparator === undefined)
    const renderer = scenario?.renderer ?? document.renderer
    return scenario && typeof scenario.id === 'string' && typeof renderer === 'string'
      ? [{key: `${directory}/${scenario.id}`, directory, renderer, scenario}]
      : []
  })

const git = (cwd: string, ...args: string[]) => {
  const result = spawnSync(
    'git',
    ['-c', 'user.name=Harness', '-c', 'user.email=harness@example.invalid', '-c', 'commit.gpgsign=false', ...args],
    {
      cwd,
    },
  )
  expect(result.status, String(result.stderr)).toBe(0)
}

const inspectorClient = fileURLToPath(new URL('../../../host/inspector/dist/client/', import.meta.url))

/** The Inspector's built assets, copied into `directory` with each built renderer bundle and its manifest in place. */
function currentAssets(directory: string): string {
  const assets = join(directory, 'assets')
  if (!existsSync(join(inspectorClient, 'renderers/index.json'))) {
    throw new Error(`Build the Inspector first (npm run tools -- build packages/host/inspector): ${inspectorClient}`)
  }
  cpSync(inspectorClient, assets, {recursive: true})
  const indexFile = join(assets, 'renderers/index.json')
  const index: unknown = JSON.parse(readFileSync(indexFile, 'utf8'))
  if (!isRecord(index) || !Array.isArray(index.renderers)) throw new Error(`Unreadable renderer index: ${indexFile}`)
  let entries: unknown[] = index.renderers
  for (const bundle of inspectorArguments().bundles) {
    const manifest: unknown = JSON.parse(readFileSync(join(bundle, 'renderer.json'), 'utf8'))
    if (!isRecord(manifest) || typeof manifest.name !== 'string') continue
    const name = manifest.name
    const target = join(assets, 'renderers', name)
    rmSync(target, {recursive: true, force: true})
    cpSync(bundle, target, {recursive: true})
    entries = entries.map(entry => (isRecord(entry) && entry.name === name ? manifest : entry))
  }
  writeFileSync(indexFile, JSON.stringify({...index, renderers: entries}))
  return assets
}

/**
 * This worker's copy of the assets, made by its first snapshot: projects that skip every snapshot make none. Tests run
 * fully parallel, so `afterAll` can run between this file's tests in one worker: it removes the copy, and the next
 * snapshot makes another.
 */
let workspace: string | undefined, assets: string | undefined
const workerAssets = () => (assets ??= currentAssets((workspace = mkdtempSync(join(tmpdir(), 'projections-harness-assets-')))))
test.afterAll(() => {
  if (workspace) rmSync(workspace, {recursive: true, force: true})
  workspace = undefined
  assets = undefined
})

test('every built-in renderer has a comparison scenario to snapshot', () => {
  expect(cases.map(item => item.directory)).toContain('api')
})

for (const {key, directory, renderer, scenario} of cases) {
  test(`${key}: its default PNG is the same bytes twice`, async () => {
    const info = test.info()
    test.skip(
      info.project.name !== 'chromium-desktop' && !(process.platform === 'darwin' && info.project.name === 'webkit-desktop'),
      'The CLI draws in Chrome whatever the project: once per platform.',
    )
    test.slow()
    const assetsDirectory = workerAssets()
    const repository = mkdtempSync(join(tmpdir(), 'projections-harness-snapshot-'))
    try {
      git(repository, 'init', '--quiet', '--template=')
      mkdirSync(join(repository, '.projections/snapshot'), {recursive: true})
      // The definition only names the renderer: the comparison is of the scenario's own extractions.
      writeFileSync(
        join(repository, '.projections/snapshot/projection.json'),
        JSON.stringify({id: 'snapshot', renderer, extractor: {command: ['node', '-e', '']}}),
      )
      git(repository, 'add', '--all')
      git(repository, 'commit', '--quiet', '-m', 'definition')
      const extraction = (side: 'before' | 'after') => {
        const value = scenario[side]
        if (typeof value === 'string') return join(renderers, directory, value)
        const file = join(repository, `${side}.json`)
        writeFileSync(file, JSON.stringify(value))
        return file
      }
      const [before, after] = [extraction('before'), extraction('after')]
      const render = (run: string) => {
        const png = join(repository, `${run}.png`)
        const shot = spawnSync(
          cli,
          ['compare', '-p', 'snapshot', '--before-extraction', before, '--after-extraction', after, '--png', png],
          {
            cwd: repository,
            env: {...process.env, PROJECTIONS_INSPECTOR_ASSETS: assetsDirectory},
            timeout: 120_000,
          },
        )
        const noBrowser = String(shot.stderr).includes('No Chrome, Chromium or Microsoft Edge was found')
        test.skip(noBrowser && !process.env.CI, 'no Chrome, Chromium or Edge is installed')
        expect(shot.status, String(shot.stderr)).toBe(0)
        return readFileSync(png)
      }
      const first = render('first'),
        second = render('second')
      if (!first.equals(second)) {
        await info.attach('first.png', {body: first, contentType: 'image/png'})
        await info.attach('second.png', {body: second, contentType: 'image/png'})
      }
      const size = (png: Buffer) => `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}, ${png.length} bytes`
      expect(first.equals(second), `two PNGs of the same comparison differ: ${size(first)} and ${size(second)}`).toBe(true)
    } finally {
      rmSync(repository, {recursive: true, force: true})
    }
  })
}
