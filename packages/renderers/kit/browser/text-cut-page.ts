// The text-cut page's script (text-cuts.spec.ts bundles it): a group whose title is longer than its band, as the kit
// draws it, and boxes that cut their text with a CSS ellipsis, so the `wrap-before-cut` measure runs on them.
import {createElement as h} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {textCuts} from '../../testing/src/measure/text-cuts.js'
import {ContentView, Group} from '../src/react/layout-components.js'
import {densityCut} from '../src/cut.js'
import {Identifier} from '../src/react/components.js'
import {wordBreaks} from '../../testing/src/measure/text-breaks.js'
import '../react.css'

declare global {
  var showCuts: (width: number) => void
  var cuts: () => ReturnType<typeof textCuts>
  var titleLines: () => number
  var showDigest: (width: number) => void
  var digestBox: () => {width: number; whole: number; shown: string; breaks: number}
}

/** An action pinned by its digest, as GitHub Actions names a container step. */
export const pinnedAction = 'docker://prominfra/prombench:master@sha256:6c415b0ea1c1d843a782fcc27976fefa1cc9032eb17e997cf94a1ba400f5d24b'

/** A title of words, as a scheduled task names itself, longer than a phone's band. */
export const longTitle = 'Refresh upcoming and missing episodes from every configured metadata provider'

const container = document.getElementById('root')
if (!container) throw new Error('The page has no #root')
const root = createRoot(container)

/** A box that cuts its text on one line with an ellipsis, as a renderer's own CSS might. */
const cut = (className: string, text: string, extra: Record<string, string> = {}) =>
  h(
    'div',
    {
      className,
      style: {width: '120px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'},
      ...extra,
    },
    text,
  )

globalThis.showCuts = width => {
  flushSync(() => {
    root.render(
      h(
        'div',
        {className: 'pk', style: {width}},
        h(ContentView, {
          children: [
            h(Group, {key: 'group', title: longTitle, children: h('p', null, 'Body')}),
            cut('words', 'Optimize the media library database'),
            cut('word', 'ChapterImagesExtractionTaskWorkerQueue'.toLowerCase()),
            cut('status', 'Modified in the configured environment', {'data-projections-surface': 'status'}),
            cut('dense', 'Refresh upcoming and missing episodes', densityCut('Refresh upcoming and missing episodes')),
            cut('untitled', 'Refresh upcoming and missing series', {'data-projections-cut': 'density'}),
            h('p', {key: 'script', className: 'script'}, 'Clean the transcode…'),
            h('p', {key: 'placeholder', className: 'placeholder'}, 'body?: {…} (multipart/form-data)'),
            h('p', {key: 'start', className: 'start', ...densityCut('Clean the transcode directory')}, '…transcode directory'),
          ],
        }),
      ),
    )
  })
}

globalThis.cuts = () => textCuts()
globalThis.titleLines = () => {
  const title = document.querySelector('.pk-group-label')
  if (!title) return 0
  const range = document.createRange()
  range.selectNodeContents(title)
  return new Set([...range.getClientRects()].filter(box => box.width > 0).map(box => Math.round(box.top))).size
}

globalThis.showDigest = width => {
  flushSync(() => {
    root.render(h('div', {className: 'pk', style: {width}}, h('p', null, h(Identifier, null, pinnedAction))))
  })
}

globalThis.digestBox = () => {
  const box = document.querySelector('.pk-hash')
  const text = box?.querySelector('.pk-unbreakable-text')
  if (!(box instanceof HTMLElement) || !(text instanceof HTMLElement)) return {width: 0, whole: 0, shown: '', breaks: -1}
  return {width: box.getBoundingClientRect().width, whole: text.scrollWidth, shown: text.textContent, breaks: wordBreaks().length}
}
