// The Copilot app canvas extension the CLI installs (packages/integrations/copilot-canvas/extension.mjs), loaded with a
// stand-in for the app's extension SDK and a fake `projections` CLI.
import assert from 'node:assert/strict'
import {chmod, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {registerHooks} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {pathToFileURL} from 'node:url'

const extension = new URL('../../integrations/copilot-canvas/extension.mjs', import.meta.url)

/** Loads the extension in `workspace` (the session's workspace), returning the canvas it creates. */
async function load(workspace) {
  const sdk = join(workspace, 'sdk.mjs')
  await writeFile(
    sdk,
    `export class CanvasError extends Error {}
export function createCanvas(config) { globalThis.projectionsCanvas = config; return config }
export async function joinSession() { return {workspacePath: ${JSON.stringify(workspace)}} }
`,
  )
  const hooks = registerHooks({
    resolve: (specifier, context, next) =>
      specifier === '@github/copilot-sdk/extension' ? {url: pathToFileURL(sdk).href, shortCircuit: true} : next(specifier, context),
  })
  try {
    await import(`${extension.href}?${Date.now()}`)
  } finally {
    hooks.deregister()
  }
  return globalThis.projectionsCanvas
}

test(
  'canvases opened together keep every instance in a whole record, and a damaged record is ignored',
  {skip: process.platform === 'win32'},
  async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'projections-canvas-test-'))
    const previous = process.env.PROJECTIONS_CLI
    try {
      const cli = join(workspace, 'projections')
      await writeFile(
        cli,
        `#!/bin/sh
if [ "$1" = mcp ]; then echo '{"jsonrpc":"2.0","id":2,"result":{"tools":[]}}'; cat >/dev/null; exit 0; fi
echo '{"url":"http://127.0.0.1:1/"}'
`,
      )
      await chmod(cli, 0o755)
      process.env.PROJECTIONS_CLI = cli
      const canvas = await load(workspace)
      const open = index =>
        canvas.open({
          instanceId: `canvas-${index}`,
          input: {projection: `p${index}`, viewer: `v${index}`},
          session: {workingDirectory: workspace},
        })
      await Promise.all([0, 1, 2, 3].map(open))
      const record = join(workspace, 'projections-canvas.json')
      const shown = JSON.parse(await readFile(record, 'utf8'))
      assert.deepEqual(Object.keys(shown).toSorted(), ['canvas-0', 'canvas-1', 'canvas-2', 'canvas-3'])

      await writeFile(record, '{"canvas-0":"{}"}garbage')
      assert.equal((await open(4)).url, 'http://127.0.0.1:1/')
      assert.deepEqual(Object.keys(JSON.parse(await readFile(record, 'utf8'))), ['canvas-4'])
    } finally {
      if (previous === undefined) delete process.env.PROJECTIONS_CLI
      else process.env.PROJECTIONS_CLI = previous
      await rm(workspace, {recursive: true, force: true})
    }
  },
)
