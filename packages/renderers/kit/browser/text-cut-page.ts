// The text-cut page's script (text-cuts.spec.ts bundles it): a group whose title is longer than its band, as the kit
// draws it, and boxes that cut their text with a CSS ellipsis, so the `wrap-before-cut` measure runs on them.
import {createElement as h} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {textCuts} from '../../testing/src/measure/text-cuts.js'
import {CardGrid, ContentView, EntityCard, Group} from '../src/react/layout-components.js'
import {Fact, Facts} from '../src/react/facts.js'
import {ValueChange} from '../src/react/diff-components.js'
import {ValueList} from '../src/react/value-list.js'
import {densityCut} from '../src/cut.js'
import {Identifier} from '../src/react/components.js'
import {BreakableText} from '../src/react/breakable.js'
import {textNodes, wordBreaks} from '../../testing/src/measure/text-breaks.js'
import '../react.css'

declare global {
  var showCuts: (width: number) => void
  var showZoomedCuts: (scale: number) => void
  var cuts: () => ReturnType<typeof textCuts>
  var titleLines: () => number
  var showDigest: (width: number) => void
  var showSignature: (width: number | 'max-content') => void
  var signatureWidths: () => {humps: number; whole: number}
  var signatureLines: () => string[]
  var showChange: (width: number) => void
  var changeBreaks: () => ReturnType<typeof wordBreaks>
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
            cut('short-title', 'Clean the cache directory', {'data-projections-cut': 'density', title: 'x'}),
            h('p', {key: 'script', className: 'script'}, 'Clean the transcode…'),
            h('p', {key: 'script-nested'}, h(BreakableText, {text: 'Load configured implementation…'})),
            h(
              'p',
              {key: 'script-nested-dense', ...densityCut('Load configured implementation details')},
              h(BreakableText, {text: 'Load configured implementation…'}),
            ),
            h('p', {key: 'placeholder', className: 'placeholder'}, 'body?: {…} (multipart/form-data)'),
            // SVG: a middle cut on one line is reported; a diff card's excerpt of a long change is not.
            h(
              'svg',
              {key: 'svg', width: 300, height: 40},
              h('text', {x: 0, y: 14}, 'Refresh…missing episodes'),
              h('text', {x: 0, y: 32, 'data-projections-excerpt': ''}, '…prefix.prefix.new'),
            ),
            h('p', {key: 'start', className: 'start', ...densityCut('Clean the transcode directory')}, '…transcode directory'),
          ],
        }),
      ),
    )
  })
}

/**
 * Two boxes cut on one line in a stage zoomed by `scale` (a transform): one whose first word fits its box, so it could
 * wrap, and one whose first word alone is wider than it, so it couldn't, whatever the zoom.
 */
globalThis.showZoomedCuts = scale => {
  flushSync(() => {
    root.render(
      h(
        'div',
        {className: 'pk', style: {transform: `scale(${scale})`, transformOrigin: '0 0'}},
        cut('fits', 'Optimize the media library database'),
        cut('wide', 'Chapterimagesextractiontaskworker queue'),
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

/** A Python signature's parameter, as pydantic's core schema names one (trial F-9c5358ce04be). */
export const parameter = 'function: WithInfoValidatorFunction'

globalThis.showSignature = width => {
  flushSync(() => {
    root.render(h('div', {className: 'pk', style: {width}}, h('p', {className: 'signature'}, h(Identifier, null, parameter))))
  })
}

/**
 * The widths the signature takes on one line, as this browser's fonts draw it: through its type's first humps
 * (`function: WithInfoValidator`) and whole, each with its identifier's own padding and border.
 */
globalThis.signatureWidths = () => {
  globalThis.showSignature('max-content')
  const box = document.querySelector('.signature .pk-identifier')
  const nodes = textNodes(box ?? document.body)
  const [first] = nodes
  if (!box || !first) return {humps: 0, whole: 0}
  const range = document.createRange()
  range.selectNodeContents(box)
  const text = range.getBoundingClientRect().width
  const chrome = box.getBoundingClientRect().width - text
  // The humps end where `Function` starts, in whichever of the identifier's text nodes holds it.
  let left = parameter.indexOf('Function')
  const end = nodes.find(node => {
    if (left <= node.data.length) return true
    left -= node.data.length
    return false
  })
  range.setStart(first, 0)
  range.setEnd(end ?? first, left)
  return {humps: range.getBoundingClientRect().width + chrome, whole: text + chrome}
}

/** The signature's text on each line it is drawn on, from where its characters are drawn. */
globalThis.signatureLines = () => {
  const lines = new Map<number, string>()
  const range = document.createRange()
  for (const node of textNodes(document.querySelector('.signature') ?? document.body)) {
    for (let offset = 0; offset < node.data.length; offset++) {
      range.setStart(node, offset)
      range.setEnd(node, offset + 1)
      const box = range.getBoundingClientRect()
      if (!box.width) continue
      const top = Math.round(box.top)
      lines.set(top, `${lines.get(top) ?? ''}${node.data.charAt(offset)}`)
    }
  }
  return [...lines.entries()].toSorted(([a], [b]) => a - b).map(([, text]) => text.trim())
}

/** A Helm value's change in a narrow card, as a Kubernetes chart's card draws one (paperless-ngx trial F-ada7b9547114). */
globalThis.showChange = width => {
  const change = h(ValueChange, {code: true, before: '.Values.serviceMonitor.enabled', after: '.Values.metrics.serviceMonitor.enabled'})
  const card = h(EntityCard, {
    id: 'webhook',
    label: 'MutatingWebhookConfiguration',
    titleFont: 'code',
    kind: 'Resource',
    selected: false,
    onSelect: () => undefined,
    children: h(Facts, {
      children: [
        h(Fact, {key: 'condition', label: 'condition', font: 'code', children: change}),
        // A list's members as text, as a settings renderer draws them (paperless-ngx trial F-ada7b9547114).
        h(Fact, {
          key: 'parsers',
          label: 'parsers',
          font: 'code',
          children: h(ValueChange, {
            variant: 'text',
            code: true,
            before: ['paperless.settings.CONVERT_BINARY', 'paperless.settings.CONVERT_TMPDIR'],
            after: ['paperless.settings.CONVERT_TMPDIR'],
          }),
        }),
        // Sides that are lists, stacked: each item read on its own, not one side as one word (`alpha|beta`).
        h(Fact, {
          key: 'stages',
          label: 'stages',
          children: h(ValueChange, {
            before: h(ValueList, {label: 'Before', layout: 'stack', items: ['alpha', 'beta'].map(label => ({key: label, label}))}),
            after: h(ValueList, {label: 'After', layout: 'stack', items: ['alpha', 'gamma'].map(label => ({key: label, label}))}),
          }),
        }),
      ],
    }),
  })
  flushSync(() => {
    root.render(h('div', {className: 'pk', style: {width}}, h(ContentView, {children: h(CardGrid, {children: card})})))
  })
}

globalThis.changeBreaks = () => wordBreaks()
