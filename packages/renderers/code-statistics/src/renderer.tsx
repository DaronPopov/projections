import {useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject} from 'react'
import {
  codeStatisticsControlsFor,
  codeStatisticsOptions,
  categoryPalette,
  drawnSize,
  sharedScale,
  humanizeKind,
  languageCategory,
  plainCategory,
  type RendererLegend,
} from '@githubnext/projections-renderer-kit'
import {
  EmptyDomain,
  StatusNotice,
  useFrameFill,
  useFrameSizing,
  useDrawnPart,
  useLegend,
  type RendererProps,
} from '@githubnext/projections-renderer-kit/react'
import {genericMetrics, sentenceCase, sharedUnit, type StatisticsKey} from '@githubnext/projections-renderer-sdk/presentation'
import type {Entity} from '@githubnext/projections-schemas'
import {codeStatisticsMeasures, statisticsMotion, type StatisticsMotion} from './timeline.js'
import type {accepts} from './accepts.js'
import {BarsChart} from './bars.js'
import {statisticsColumns} from './columns.js'
import {rowPresentation} from './presentation.js'
import {amount, composition, compositionSeries, languageSeries, type Series} from './series.js'
import {ShareChart} from './share.js'
import {StatisticsTable, statisticsTableControls} from './table.js'
import {DiffShareChart} from './share-diff.js'
import {statisticsRowLimit} from './constants.js'
export {statisticsRowLimit} from './constants.js'

/** Diff mode draws one static frame: every language of either revision at its After count, fully present. */
const settled: StatisticsMotion = {size: 1, opacity: 1, mix: 1, local: 1}

/** What generic measurements' rows are: their shared entity kind (`scope`), else `item`. */
function metricRows(entities: readonly (Entity | undefined)[]): string {
  const kinds = new Set(entities.flatMap(entity => (entity ? [entity.kind] : [])))
  const [kind] = kinds
  return kinds.size === 1 && kind ? humanizeKind(kind).singular : 'item'
}

/**
 * What a statistics chart's rows are, what it counts and its legend's title, by what it charts: an extraction's
 * measurements (rows of its kind, in its unit), languages (in the measure's unit) or line kinds.
 */
function chartPresentation(
  metrics: boolean,
  byLanguage: boolean,
  metricRowsOf: () => string,
  unit: string | undefined,
  measure: string,
): {rows: string; noun: string; legendTitle: string} {
  if (metrics) {
    const rows = metricRowsOf()
    return {rows, noun: unit ?? 'value', legendTitle: sentenceCase(humanizeKind(rows).plural)}
  }
  if (byLanguage) return {rows: 'language', noun: codeStatisticsMeasures.find(item => item.id === measure)!.unit, legendTitle: 'Languages'}
  return {rows: 'line kind', noun: 'lines', legendTitle: 'Line kinds'}
}

export function CodeStatisticsRenderer(props: RendererProps<typeof accepts>) {
  const {model, schedule, progress, highlighting, comparing, selectedId, onSelect, locale} = props
  const diff = props.diff && comparing
  // Files, measure, grouping and chart are host-drawn controls; Files is offered when the extraction counts tests.
  // Generic measurements (no line counts) draw each entity's `data.value`, so only the chart is offered.
  const entities = useMemo(() => model.entities.flatMap(row => [row.before, row.after]), [model])
  const metrics = useMemo(() => genericMetrics(entities), [entities])
  const options = codeStatisticsOptions(props.controls)
  const measure: StatisticsKey = metrics ? 'value' : options.measure
  const byLanguage = metrics || options.byLanguage
  const scope = metrics ? 'all' : options.scope
  const chart = options.chart
  const {declareControls} = props
  // The table chart adds its sort, which its headings set too.
  const declared = useMemo(
    () => [...codeStatisticsControlsFor(entities), ...(chart === 'table' ? statisticsTableControls(metrics) : [])],
    [entities, chart, metrics],
  )
  useEffect(() => declareControls(declared), [declared, declareControls])
  const motionOf = useMemo(() => (diff ? () => settled : statisticsMotion(model, schedule)), [diff, model, schedule])
  const patternId = `stat-hatch-${useId().replaceAll(/[^\w-]/gu, '')}`
  const number = useMemo(() => {
    const format = new Intl.NumberFormat(locale)
    return (value: number) => format.format(value)
  }, [locale])
  // Two significant figures: never more than four characters, so it fits the smallest donut's hole.
  const compact = useMemo(() => {
    const format = new Intl.NumberFormat(locale, {notation: 'compact', maximumSignificantDigits: 2})
    return (value: number) => format.format(value)
  }, [locale])

  // Every language the comparison presents, present or not. Keeping the set
  // stable is what lets a language leave without shuffling its neighbours'
  // colours or snapping the rows below it upwards.
  const tracked = model.entities
  const motions = useMemo(() => new Map(tracked.map(change => [change.id, motionOf(change.id, progress)])), [tracked, motionOf, progress])

  // Colors depend only on each language and the whole document, never on progress, so they hold for the transition.
  // Generic measurements name things, not languages, so they take categorical colors chosen to stay apart.
  const categories = useMemo(
    () =>
      new Map(
        tracked.map(change => {
          const name = (change.after ?? change.before)?.label ?? change.id
          return [change.id, metrics ? plainCategory(change.id, name) : languageCategory(name)]
        }),
      ),
    [tracked, metrics],
  )
  const palette = useMemo(
    () =>
      categoryPalette(
        tracked.map(change => ({
          category: categories.get(change.id)!,
          weight: Math.max(amount(change.before, measure, scope), amount(change.after, measure, scope)),
        })),
        props.colorMode,
        {distinct: metrics},
      ),
    [tracked, categories, measure, scope, props.colorMode, metrics],
  )
  const series: Series[] = useMemo(
    () =>
      byLanguage
        ? languageSeries({tracked, motions, measure, scope, diff, palette, categories})
        : compositionSeries({tracked, motions, scope}),
    [tracked, motions, measure, byLanguage, scope, palette, categories, diff],
  )

  const unit = useMemo(() => sharedUnit(entities), [entities])
  const {rows, noun, legendTitle} = chartPresentation(metrics, byLanguage, () => metricRows(entities), unit, measure)
  const shown = series.slice(0, statisticsRowLimit)
  // The share chart's colour key, drawn once by the host. Series order and colour depend only on the larger of the two
  // counts, and labels are the latest revision's, so the key never changes while scrubbing.
  const legendKey =
    chart === 'share'
      ? shown.map(item => {
          const change = item.entity ? tracked.find(entry => entry.id === item.id) : undefined
          const entity = change && (change.after ?? change.before)
          return {label: entity ? entity.label : item.label, ...item.swatch}
        })
      : []
  const legend: RendererLegend | undefined = legendKey.length ? {title: legendTitle, items: legendKey} : undefined
  useLegend(props.reportLegend, legend)
  const p = rowPresentation({diff, grouping: rows, noun, highlighting, emphasis: props.emphasis, selectedId, onSelect, number, compact})
  const total = series.reduce((sum, item) => sum + p.value(item), 0)
  const totalBefore = series.reduce((sum, item) => sum + item.before, 0)
  const totalAfter = series.reduce((sum, item) => sum + item.after, 0)
  // One scale for both revisions, so a bar has one length in the diff, either held pane and at every progress.
  const scale = Math.max(1, sharedScale(shown, (count: number) => count).max)
  const labels = byLanguage
    ? tracked.flatMap(change => [change.before?.label ?? '', change.after?.label ?? ''])
    : composition.map(part => part.label)
  const columns = statisticsColumns({shown, tracked, labels, count: p.count, number, diff, highlighting})
  // The share chart is one centred drawing on the stage, not cards, so it always fills its frame (`.pk[data-fill]`). A
  // host that sizes the frame itself (a tab, a gallery's stage) gets it grown to the frame's height; a content-sized
  // host gets it at its own size, its natural height reported as the content's.
  const share = chart === 'share' && shown.length > 0
  const fills = useFrameSizing() !== 'content' && share
  const panel = useRef<HTMLDivElement>(null)
  // A chart draws each series it shows once, as a slice or bar with its row of values, unless the series is wholly faded
  // out (a language the revision shown doesn't have); a table's rows report themselves.
  const drawnSeries = shown.filter(item => item.presence > 0)
  useDrawnPart(chart !== 'table' && shown.length > 0 ? drawnSize(drawnSeries) : undefined)

  // What the panel draws: nothing counted, else the table, the bars, or the share chart (the diff's, or a revision's).
  const chartBody = () => {
    if (chart === 'table' ? !tracked.length : !shown.length) {
      return (
        <EmptyDomain title="Nothing counted at this point">
          {metrics ? 'This extraction has no measurements to show.' : 'This extraction has no language counts to show.'}
        </EmptyDomain>
      )
    }
    if (chart === 'table') {
      return (
        <StatisticsTable
          props={props}
          metrics={metrics}
          rows={metrics ? rows : 'language'}
          scope={scope}
          rowProgress={id => (diff ? 1 : (motions.get(id)?.local ?? 1))}
        />
      )
    }
    if (chart === 'bars') return <BarsChart shown={shown} scale={scale} p={p} />
    if (diff) return <DiffShareChart shown={shown} total={total} totalBefore={totalBefore} totalAfter={totalAfter} p={p} />
    return <ShareChart shown={shown} total={total} patternId={patternId} p={p} />
  }

  return (
    <div className="statistics-view pk-stage" style={columns} data-diff-highlighting={comparing} data-fills={fills ? '' : undefined}>
      <div ref={panel} className="statistics-panel" data-chart={chart} data-projections-content="">
        {/* The host's summary bar states the total, its change and the languages; the chart starts at the top. */}
        {/* The table lists every language whatever the measure counts, so only an extraction without any is empty. */}
        {chartBody()}

        {chart !== 'table' && series.length > shown.length && (
          <StatusNotice>
            Showing the largest {statisticsRowLimit} of {series.length} {metrics ? humanizeKind(rows).plural : 'languages'}. Use the host's
            table for the complete model.
          </StatusNotice>
        )}
        {!byLanguage && chart !== 'table' && (
          <p className="domain-caption">Every physical line counts once. A line carrying both code and a comment counts as code.</p>
        )}
      </div>
      {/* After the panel, so its ref is set when this measures it. */}
      {fills ? <FillsFrame /> : share && <NaturalFill panel={panel} />}
    </div>
  )
}

/** While mounted, the renderer fills its frame's height (see `useFrameFill`), reporting no content height of its own. */
function FillsFrame() {
  useFrameFill(undefined)
  return null
}

/**
 * While mounted, the renderer fills its frame's height at its own size: it reports the panel's height and the stage's
 * padding around it as the content's, for a host that sizes the frame to the content.
 */
function NaturalFill({panel}: {panel: RefObject<HTMLDivElement | null>}) {
  const [height, setHeight] = useState<number>()
  useLayoutEffect(() => {
    const element = panel.current
    const view = element?.parentElement
    if (!element || !view) return undefined
    const measure = () => {
      const style = getComputedStyle(view)
      const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom)
      setHeight(Math.ceil(element.getBoundingClientRect().height + padding))
    }
    // Now, before paint: a frame acknowledged before the observer's first report would otherwise carry no height.
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    observer.observe(view)
    return () => observer.disconnect()
  }, [panel])
  useFrameFill(height)
  return null
}
