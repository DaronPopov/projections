// An item's label in HTML, run by run, each in the font its extractor declared (`labelRuns`): for rows, chips and
// lists, beside the graph card's SVG label (`CardLines`). Nothing here reads the label's words to choose a font.
import {identifier, keyed, labelRun, type LabelRun} from '@githubnext/projections-renderer-sdk/presentation'
import type {LabelCut} from '../label-runs.js'
import {BreakableText} from './breakable.js'

/**
 * An item's label as its runs (`labelRuns`, or a row's `rowLabelRuns`): code runs in monospace, marked as identifiers,
 * text runs in the UI font, each marked as its run (`labelRun`) for the `code-font` check. Whole, it wraps between
 * runs and at each code run's break opportunities (`BreakableText`); with `truncate` it stays on one line and the
 * browser cuts its `end` (a name) or its `start` (a path) with an ellipsis, each run keeping its font. `title` is the
 * whole label for a cut one.
 */
export function LabelText({
  runs,
  truncate = false,
  className,
}: {
  runs: readonly LabelRun[]
  truncate?: LabelCut | false
  className?: string
}) {
  const whole = runs.map(run => run.text).join('')
  const cut = truncate !== false
  const classes = ['pk-label-text', cut && 'pk-truncate', truncate === 'start' && 'pk-truncate-start', className].filter(Boolean)
  return (
    <span className={classes.join(' ')} title={cut ? whole : undefined}>
      <span className="pk-label-runs">
        {keyed(runs, run => `${run.format}:${run.text}`).map(([key, run]) =>
          run.format === 'code' ? (
            <span key={key} {...identifier} {...labelRun('code')}>
              {cut ? run.text : <BreakableText text={run.text} />}
            </span>
          ) : (
            <span key={key} {...labelRun('text')}>
              {run.text}
            </span>
          ),
        )}
      </span>
    </span>
  )
}
