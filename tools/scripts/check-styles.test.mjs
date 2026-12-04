import assert from 'node:assert/strict'
import test from 'node:test'
import stylelint from 'stylelint'
import {config, ruleName} from './check-styles.mjs'

const flagged = async code => {
  const {results} = await stylelint.lint({code, config})
  return results[0].warnings.filter(warning => warning.rule === ruleName).map(warning => warning.line)
}

test('!important in a rule that selects a .ph- class is flagged', async () => {
  assert.deepEqual(await flagged('.phv-root[data-fill] .ph-panes > .ph-pane {\n  border: 0 !important;\n}'), [2])
  assert.deepEqual(await flagged('.ph-swipe-line { background: red ! important; }'), [1])
})

test('!important nested in or under a .ph- rule is flagged', async () => {
  assert.deepEqual(await flagged('@media (min-width: 1px) {\n  .host .ph-pane { gap: 0 !important; }\n}'), [2])
  assert.deepEqual(await flagged('.ph-panes {\n  & .label { padding: 0 !important; }\n}'), [2])
})

test('custom properties, plain declarations and !important outside the stage pass', async () => {
  assert.deepEqual(await flagged('.phv-root .ph-panes { --pj-pane-band-rule: red; gap: 0; }'), [])
  assert.deepEqual(await flagged('.pj-root :where([hidden]) { display: none !important; }'), [])
  assert.deepEqual(await flagged('.graph-panel { padding: 0 !important; }'), [])
})

test("globs lint another host's stylesheets, relative to the working directory", async () => {
  const {execFileSync, spawnSync} = await import('node:child_process')
  const {mkdtempSync, mkdirSync, writeFileSync, rmSync} = await import('node:fs')
  const {join} = await import('node:path')
  const {tmpdir} = await import('node:os')
  const {fileURLToPath} = await import('node:url')
  const script = fileURLToPath(new URL('check-styles.mjs', import.meta.url))
  const host = mkdtempSync(join(tmpdir(), 'check-styles-'))
  try {
    mkdirSync(join(host, 'skin'))
    writeFileSync(join(host, 'skin', 'stage.css'), '.skin .ph-pane {\n  gap: 0 !important;\n}\n')
    const failed = spawnSync(process.execPath, [script, 'skin/**/*.css'], {cwd: host, encoding: 'utf8'})
    assert.notEqual(failed.status, 0)
    // `path.relative` writes the native separator.
    assert.match(failed.stderr, /skin[\\/]stage\.css:2: Unexpected !important on gap/u)
    writeFileSync(join(host, 'skin', 'stage.css'), '.skin .ph-pane {\n  --pj-pane-band-inset: 0;\n}\n')
    assert.match(execFileSync(process.execPath, [script, 'skin/**/*.css'], {cwd: host, encoding: 'utf8'}), /1 host stylesheets/u)
  } finally {
    rmSync(host, {recursive: true, force: true})
  }
})
