// The value list page's script (value-lists.spec.ts bundles it): an inline `ValueList` of JSON field names in the code
// font, in a card narrow enough that a long camelCase name wraps, its items selectable or not, and changed or not; and,
// if asked, a subtitle in the code font too long for the card, the list as a fact's value, and its separators as code.
import {createElement as h} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {Fact, Facts, ValueList, type ValueItem} from '../src/react/facts.js'
import {CardGrid, ContentView, EntityCard, Stack} from '../src/react/layout-components.js'
import {Prose} from '../src/react/components.js'
import {ValueMark} from '../src/react/value-mark.js'
import {Code, Text} from '../src/react/type.js'
import {wordBreaks} from '../../testing/src/measure/text-breaks.js'
import '../react.css'

declare global {
  var showValueLists: (emphasis: number, subtitles?: boolean, facts?: boolean, literal?: boolean) => void
  var textBreaks: () => ReturnType<typeof wordBreaks>
  var showProse: (width: number) => void
  var showCode: (width: number) => void
}

// A camelCase name that wraps, and one word too long for the card, set whole and cut with an ellipsis.
const names = ['closed', 'closedAt', 'closedByPullRequestsReferences', 'comments', 'payloadwithoutanybreakopportunity', 'createdAt']
const items = (prefix: string, changed: boolean, selectable: boolean): ValueItem[] =>
  names.map(name => ({
    key: name,
    label: name,
    ...(changed && (name.startsWith('closedBy') || name.startsWith('payload')) ? {change: 'added' as const} : {}),
    ...(changed && name === 'comments' ? {change: 'removed' as const} : {}),
    ...(selectable ? {entityId: `${prefix}:${name}`} : {}),
  }))

const container = document.getElementById('root')
if (!container) throw new Error('The page has no #root')
const root = createRoot(container)
globalThis.showValueLists = (emphasis, subtitles = false, facts = false, literal = false) => {
  const card = (id: string, changed: boolean, selectable: boolean) => {
    const list = h(ValueList, {
      label: 'JSON fields',
      font: 'code',
      items: items(id, changed, selectable),
      emphasis,
      ...(selectable ? {onSelect: () => undefined, selectedId: null} : {}),
      // A list whose commas are the language's own literal syntax.
      ...(literal ? {separatorFont: 'code' as const} : {}),
    })
    return h(EntityCard, {
      key: id,
      id,
      label: id,
      kind: 'Command',
      // A subtitle in the code font, one long name with separators, wider than the card.
      ...(subtitles ? {subtitle: 'AccountSessionRegistry#authenticate_user_by_token', subtitleFont: 'code' as const} : {}),
      selected: false,
      onSelect: () => undefined,
      emphasis: 0,
      // The list as a fact's value, beside its name, as a card's facts set it.
      children: facts ? h(Facts, {valueFont: 'code', children: h(Fact, {label: 'fields', children: list})}) : list,
    })
  }
  flushSync(() => {
    root.render(
      h(
        'div',
        {className: 'pk', 'data-mode': 'comparison', style: {width: '260px'}},
        h(ContentView, {
          children: h(CardGrid, {
            label: 'Commands',
            children: [card('plain', false, false), card('selectable', false, true), card('changed', true, true)],
          }),
        }),
      ),
    )
  })
}

globalThis.textBreaks = () => wordBreaks()

// Prose whose inline code holds a run of separators (`--body-file`), plain and as a removed and an added run.
const passage = 'editing the description any other way, such as `gh pr edit`, `gh api`, `--body-file`, or a heredoc'
globalThis.showProse = width => {
  flushSync(() => {
    root.render(
      h(
        'div',
        {className: 'pk', 'data-mode': 'comparison', style: {width: `${width}px`}},
        h(Stack, {
          gap: 2,
          children: [
            h(Text, {key: 'plain', children: h(Prose, {children: passage})}),
            h(Text, {key: 'removed', children: h(ValueMark, {change: 'removed', sign: false, children: h(Prose, {children: passage})})}),
            h(Text, {key: 'added', children: h(ValueMark, {change: 'added', sign: false, children: h(Prose, {children: passage})})}),
          ],
        }),
      ),
    )
  })
}

// Code in running text, each name longer than the narrowest line.
globalThis.showCode = width => {
  flushSync(() => {
    root.render(
      h(
        'div',
        {className: 'pk', style: {width: `${width}px`}},
        h(Text, {
          children: [
            'Call ',
            h(Code, {key: 'navigate', children: 'navigate_to_github_item'}),
            ' or ',
            h(Code, {key: 'reply', children: 'reply_to_review_thread'}),
            '.',
          ],
        }),
      ),
    )
  })
}
