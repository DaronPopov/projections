// A summary line's runs: the field it names in code, then its words.
import type {FieldLine} from '../diff/lines.js'
import type {DiffCardSpan} from './metrics.js'

/**
 * A summary line's runs: the field it names in the code font, as written, then its words muted (`payload` `changed`);
 * its words alone when it names none (`2 more fields changed`).
 */
export const summarySpans = (field: Pick<FieldLine, 'key' | 'field'>): DiffCardSpan[] =>
  field.field === undefined
    ? [{text: field.key, tone: 'note'}]
    : [
        {text: field.field, font: 'code'},
        {text: ` ${field.key}`, tone: 'note'},
      ]
