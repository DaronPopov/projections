// A listing card's collection line: the consumers the extraction records injecting every registration of its service at
// once (a collection injection, `DiUnit.collectedBy`), under its heading, so the card never implies one registration is
// the only one used.
import {wrapText} from '@githubnext/projections-renderer-kit'
import {collectionPrefix} from './constants.js'
import {charsIn} from './diff-text.js'
import {diLineHeight, lineRoom, sansAdvance} from './geometry.js'
import type {DiUnit} from './model.js'
import type {RegistrationsTextInput, RevisionText, TextLine} from './registration-text.js'

/**
 * The collection line under the kind lines and note (ending at `y`): each revision's, when either has one. A revision
 * that has none gets no lines (an empty list, never the other's), so the Before endpoint never claims After's consumer.
 * Values that differ follow `Revisions`. Returns where it ends.
 */
export function placeCollection(
  input: Pick<RegistrationsTextInput, 'collection' | 'revisions'>,
  y: number,
): {collection?: RevisionText; end: number} {
  const {before, after} = input.collection ?? {}
  if (before === undefined && after === undefined) return {end: y}
  const start = y + diLineHeight
  const was = before === undefined || before === after ? [] : collectionLines(before, start)
  const nowStart = input.revisions === 'stacked' && was.length ? (was.at(-1)?.y ?? start) + diLineHeight : start
  const now = after === undefined ? [] : collectionLines(after, nowStart)
  const end = Math.max(y, ...[...was, ...now].map(line => line.y))
  if (before === after) return {collection: {after: now}, end}
  return {collection: {after: now, before: was}, end}
}

/**
 * The collection line for consumers `who` from `baseline`: one line when it fits, else the prefix on its own line and the
 * names wrapped under it, so a name is never split between the prefix's line and the next.
 */
function collectionLines(who: string, baseline: number): TextLine[] {
  const whole = `${collectionPrefix} ${who}`
  if (whole.length * sansAdvance <= lineRoom) return [{text: whole, y: baseline}]
  return [
    {text: collectionPrefix, y: baseline},
    ...wrapText(who, charsIn(lineRoom, sansAdvance)).map((text, index) => ({text, y: baseline + (index + 1) * diLineHeight})),
  ]
}

/**
 * A unit's collection consumers in words (`DiUnit.collectedBy`): "A", "A and B", "A and 3 more"; none when it has none.
 * A card shows them under its heading as "All injected by A" (`collectionPrefix`), so it never implies a single
 * registration is the only one used; the last row's note (`resolvedNote`) covers single injection.
 */
export function collectors(unit: DiUnit | undefined): string | undefined {
  const names = unit?.collectedBy ?? []
  const [first, second] = names
  if (first === undefined) return undefined
  if (names.length === 1) return first
  if (names.length === 2 && second !== undefined) return `${first} and ${second}`
  return `${first} and ${names.length - 1} more`
}

/**
 * Who injects a card's registrations as a collection in each revision (`collectors`, laid out by `placeCollection`): a
 * card one revision alone has shows its own in both.
 */
export function collectionNotes(before: DiUnit | undefined, after: DiUnit | undefined): {before?: string; after?: string} {
  if (!before || !after) {
    const who = collectors(after ?? before)
    return who === undefined ? {} : {before: who, after: who}
  }
  const [was, now] = [collectors(before), collectors(after)]
  return {...(was === undefined ? {} : {before: was}), ...(now === undefined ? {} : {after: now})}
}
