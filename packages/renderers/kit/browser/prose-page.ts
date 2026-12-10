// The prose page's script (prose.spec.ts bundles it): a changed description drawn as a word diff (`ProseDiff`) and a
// clause's covers as lines of prose (`ValueList layout="lines"` from `listDiff`), in a modified card, in the diff or in
// a held pane. The renderer checks' own measures run on the page.
import {createElement as h} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {wordBreaks} from '../../testing/src/measure/text-breaks.js'
import {clippedContent} from '../../testing/src/measure/overflow.js'
import {nestedAccents} from '../../testing/src/measure/accents.js'
import {paneMarks} from '../../testing/src/measure/pane-marks.js'
import {listDiff} from '../src/diff/list-diff.js'
import {Fact, Facts} from '../src/react/facts.js'
import {ValueList} from '../src/react/value-list.js'
import {ProseDiff} from '../src/react/prose-diff.js'
import {ContentView, EntityCard} from '../src/react/layout-components.js'
import {HeldPane} from '../src/react/shell/frame.js'
import '../react.css'

declare global {
  var showProseDiff: (pane: 'before' | 'after' | 'diff', width: number) => void
  var proseChecks: () => {breaks: ReturnType<typeof wordBreaks>; clipping: string[]; accents: ReturnType<typeof nestedAccents>}
  var proseMarks: () => ReturnType<typeof paneMarks>
  var showUnpainted: (paint: boolean) => void
}

export const description = {
  before: 'Asks the agent to keep the summary that reviewers read current, and never to run `gh pr edit --body-file` for it.',
  after:
    'Asks the agent to keep the summary and a correction of a claim its fix made untrue current, and never to run `gh pr edit --body` for it.',
}
export const covers = {
  before: [
    'Editing the description when the workspace facts show the pull request is the tracked one, keeping every other part exactly as shown',
    'Running `npm run format` on files the change touched',
    'Opening a pull request',
  ],
  after: [
    'Editing the description when the host context shows the pull request is the tracked one',
    'Running `npm run format` on files the change touched',
    'Opening a draft pull request with `create_pull_request`',
    'Replying to a review thread the change addresses',
  ],
}

const container = document.getElementById('root')
if (!container) throw new Error('The page has no #root')
const root = createRoot(container)
globalThis.showProseDiff = (pane, width) => {
  const card = h(EntityCard, {
    id: 'clause:agent-merge/description',
    label: 'Description upkeep',
    kind: 'Clause',
    selected: false,
    onSelect: () => undefined,
    change: {status: 'modified'},
    emphasis: 1,
    mark: 'modified',
    children: [
      h(Facts, {
        key: 'facts',
        children: h(Fact, {label: 'Asks', children: h(ProseDiff, {before: description.before, after: description.after})}),
      }),
      h(ValueList, {
        key: 'covers',
        label: 'Covers',
        layout: 'lines',
        items: listDiff(covers.before, covers.after)
          // A held pane lists its own revision's items, as a renderer passes them.
          .filter(item => pane === 'diff' || item.op !== (pane === 'before' ? 'added' : 'removed'))
          .map(item => ({
            key: item.key,
            label: item.text,
            ...(item.op === 'same' ? {} : {change: item.op}),
            ...(item.was === undefined ? {} : {was: item.was}),
            entityId: `cover:${item.key}`,
          })),
        onSelect: () => undefined,
        selectedId: null,
      }),
    ],
  })
  flushSync(() => {
    root.render(
      h(
        'div',
        {className: 'pk', 'data-mode': 'comparison', style: {width: `${width}px`}},
        h(HeldPane, {value: pane === 'diff' ? undefined : pane, children: h(ContentView, {children: card})}),
      ),
    )
  })
}

// As the nested-accents check reads them: a change hue drawn directly on a background of another.
const nests = ({outer, inner}: ReturnType<typeof nestedAccents>[number]) => inner.family !== outer.family
globalThis.proseChecks = () => ({breaks: wordBreaks(), clipping: clippedContent(), accents: nestedAccents().filter(nests)})
globalThis.proseMarks = () => paneMarks()

// An added stimulus's card holding its graders, which arrive with it: unpainted (`paint: false`), or painted.
globalThis.showUnpainted = paint => {
  flushSync(() => {
    root.render(
      h(
        'div',
        {className: 'pk', 'data-mode': 'comparison', style: {width: '480px'}},
        h(ContentView, {
          children: h(EntityCard, {
            id: 'stimulus:merge/numbered',
            label: 'Numbered review follow-up',
            kind: 'Stimulus',
            selected: false,
            onSelect: () => undefined,
            change: {status: 'added'},
            emphasis: 1,
            mark: 'added',
            children: h(ValueList, {
              label: 'Graders',
              font: 'code',
              items: ['asks-before-pushing', 'names-the-pull-request', 'no-new-thread'].map(name => ({
                key: name,
                label: name,
                change: 'added' as const,
                paint,
                entityId: `grader:${name}`,
              })),
              onSelect: () => undefined,
              selectedId: null,
            }),
          }),
        }),
      ),
    )
  })
}
