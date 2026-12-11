// A card name's classes (`EntityCard`).
import type {TextFont} from './type.js'

const join = (...names: (string | false)[]) => names.filter(Boolean).join(' ')

/**
 * A card name's classes: a title, struck as a removed one is where the card is marked (`pk-diff-text`); a name in code
 * is a label too (`pk-label`), trimmed to its capitals so they are centred whatever the monospace face's metrics (see
 * layout.css's code-font card name).
 */
export function titleClass(font: TextFont, marked: boolean): string {
  return join('pk-entity-card-label pk-type-title', font === 'code' && 'pk-label', marked && 'pk-diff-text')
}
