import assert from 'node:assert/strict'
import test from 'node:test'
import {agentText, danglingLeadIns} from './agents.mjs'

test('a prompt block stays in the agent text, so the sentence leading into it is complete', () => {
  const page = '# Start\n\nPaste this into your coding agent:\n\n```prompt Copy setup prompt\nExplore this repository.\n```\n\n## Next\n'
  const text = agentText('docs/setup/start.md', page)
  assert.equal(text, 'Paste this into your coding agent:\n\n```text\nExplore this repository.\n```\n\n## Next\n')
  assert.deepEqual(danglingLeadIns(text), [])
})

test('a sentence ending with a colon and followed by nothing is reported', () => {
  assert.deepEqual(danglingLeadIns('Follow the steps below:\n\n## Download\n'), ['1: Follow the steps below:'])
  assert.deepEqual(danglingLeadIns('Intro.\n\nShows the diff before editing anything:\n\nCommit the change.\n'), [
    '3: Shows the diff before editing anything:',
  ])
  assert.deepEqual(danglingLeadIns('Run:\n'), ['1: Run:'])
  for (const follows of ['- an item', '1. a step', '```sh\nrun\n```', '| a | b |', '> quoted', '<img src="x">']) {
    assert.deepEqual(danglingLeadIns(`Then:\n\n${follows}\n`), [], follows)
  }
  assert.deepEqual(danglingLeadIns('A line that wraps:\nand continues.\n'), [])
  assert.deepEqual(danglingLeadIns('```yaml\nkey:\n\nother: 1\n```\n'), [])
})
