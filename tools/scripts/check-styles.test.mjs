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
