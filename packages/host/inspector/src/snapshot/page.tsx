// `?view=snapshot`, the chrome-free page `projections snapshot` captures: its settings, the document, the marker,
// readiness, the frame and the page (here).

import {useEffect, useMemo, useState} from 'react'
import {
  builtinRendererDocuments,
  compatibleRenderers,
  customRenderer,
  endpointHoldMs,
  playbackTurn,
  resolveRenderer,
  withCatalogFailure,
  stepHoldMs,
  twoPaneMode,
  useProjection,
  type PaneKey,
  type RendererEntry,
  type RendererManifest,
  type ViewSubject,
  type WithheldRenderer,
} from '@githubnext/projections-host'
import {sideLabel} from '../app/revisions.js'
import type {ComparisonReview} from '@githubnext/projections-schemas'
import type {SnapshotDocument} from './document.js'
import {SnapshotFrame} from './frames.js'
import {snapshotDrawn} from './drawn.js'
import {frames, markSnapshot, markWaiting, quiet} from './marker.js'
import {sizeWaiting, snapshotReadiness} from './readiness.js'
import {snapshotScope} from './scope.js'
import type {SnapshotSettings} from './settings.js'
import {usePageViewport} from './viewport.js'
import {sleep} from '../sleep.js'

const customManifest: RendererManifest = {format: 'projections.renderer', version: 0, name: 'custom', title: 'Custom', handles: []}

export interface SnapshotPageProps {
  document: SnapshotDocument
  /** The engine's review of a comparison document (`ProjectionEngine.review`). */
  review?: ComparisonReview | undefined
  settings: SnapshotSettings
  /** Built-in renderer bundles. */
  renderers: readonly RendererEntry[]
  /** Why the built-in renderer bundles couldn't load, if they couldn't. */
  rendererFailure?: string | undefined
  /** Same-origin prefix of custom renderer bundles, `<prefix><revision>/<projection>/index.html`. */
  customRendererBase?: string | undefined
}

export function SnapshotPage({document: snapshot, review, settings, renderers, rendererFailure, customRendererBase}: SnapshotPageProps) {
  const comparing = snapshot.format === 'projections.comparison'
  const shown = comparing ? snapshot.after : snapshot
  const requested = shown.projection.renderer
  const subject = useMemo<ViewSubject>(
    () =>
      snapshot.format === 'projections.comparison'
        ? {
            mode: 'comparison',
            before: snapshot.before.extraction,
            after: snapshot.after.extraction,
            comparison: snapshot.comparison,
            ...(review ? {review} : {}),
            ...(snapshot.attribution ? {attribution: snapshot.attribution} : {}),
          }
        : {mode: 'extraction', extraction: snapshot.extraction},
    [snapshot, review],
  )
  const custom = useMemo((): RendererEntry | WithheldRenderer | undefined => {
    if (typeof requested === 'string') return undefined
    if (settings.withheld) {
      return {
        withheld: `The custom renderer ${requested.bundle} is repository code that differs from the default branch's, so it needs --trust.`,
      }
    }
    if (!customRendererBase || !settings.definition) return undefined
    return customRenderer(
      {...customManifest, title: shown.projection.title || customManifest.title},
      `${customRendererBase}${encodeURIComponent(settings.definition)}/${encodeURIComponent(shown.projection.id)}/index.html`,
    )
  }, [requested, settings.withheld, settings.definition, customRendererBase, shown.projection.id, shown.projection.title])
  const resolution = useMemo(
    () => withCatalogFailure(resolveRenderer(requested, renderers, custom, shown.extraction), requested, rendererFailure),
    [requested, renderers, custom, shown.extraction, rendererFailure],
  )
  const rendererDocuments = useMemo(() => builtinRendererDocuments(renderers), [renderers])
  const available = useMemo(() => compatibleRenderers(shown, renderers, resolution.renderer), [shown, renderers, resolution.renderer])
  const presentation = shown.provenance.definition.presentation
  const scope = useMemo(() => snapshotScope(settings, subject), [settings, subject])
  const projection = useProjection({
    subject,
    projection: {
      id: shown.projection.id,
      title: shown.projection.title,
      renderer: typeof requested === 'string' ? requested : requested.bundle,
    },
    renderers: resolution.renderer ? available : [],
    rendererDocuments,
    rendererNotice: resolution.notice,
    presentation,
    ...(settings.focus ? {focus: settings.focus} : {}),
    ...scope,
    colorMode: settings.theme,
    // Without a mode, the renderer's own default (diff when it has one), as the Inspector opens; a progress means animated.
    ...(settings.mode ? {initialMode: settings.mode} : settings.progress !== undefined ? {initialMode: 'animated' as const} : {}),
    progress: settings.progress ?? 1,
    ...(settings.direction ? {direction: settings.direction} : {}),
    playing: false,
    loop: false,
  })
  const [failure, setFailure] = useState<string | undefined>()
  const renderer = projection.renderer
  const keys: PaneKey[] = twoPaneMode(projection.mode) && comparing ? ['before', 'after'] : ['main']
  const panes = keys.map(key => projection.panes[key])
  const viewport = usePageViewport()
  // Everything that decides whether the frames show what was asked.
  const signature = JSON.stringify([
    projection.mode,
    projection.availableModes,
    panes.map(pane => [pane.status, pane.rendered, Boolean(pane.capabilities), pane.rendererErrors.at(-1) ?? '', pane.message ?? '']),
    // What the renderer says it draws, which the page marks once ready.
    panes.map(pane => pane.drawn ?? null),
    // A hugging card takes the height the renderer asks for, so a new one lays the page out again.
    settings.hug ? panes.map(pane => pane.height ?? null) : null,
    // So does the shape its content reports, which sets the page width the card asks for.
    settings.hug ? panes.map(pane => pane.aspect ?? null) : null,
    // A legend the renderer sends after it first paints changes the page too.
    projection.legend ?? null,
    // So does the summary the renderer words the bar with.
    projection.summary,
    // And the step ends and pace that time playback.
    projection.stepEnds,
    projection.baseDurationMs,
    // A frame is painted at a size, and the page marks the viewport it is ready at: a resize of either starts over.
    panes.map(pane => [pane.renderedSize ?? null, pane.frameSize ?? null, pane.resizedSincePaint ?? false]),
    viewport,
  ])
  const readiness = snapshotReadiness({
    projection,
    settings,
    comparing,
    requested,
    custom: Boolean(custom),
    notice: resolution.notice,
    catalogFailure: rendererFailure,
    panes,
  })
  const waiting = readiness === 'waiting' ? sizeWaiting(panes) : undefined
  useEffect(() => markWaiting(waiting), [waiting])
  // The first failure is the snapshot's.
  if (!failure && typeof readiness === 'object') setFailure(readiness.failure)
  useEffect(() => {
    if (failure) {
      markSnapshot('failed', failure)
      return undefined
    }
    if (readiness !== 'painted') return undefined
    const abort = new AbortController()
    // A quiet moment first: anything the renderer still sends (such as its legend) changes `signature` and starts over.
    void document.fonts.ready
      .then(() => sleep(quiet, abort.signal))
      .then(() => frames(2))
      .then(() => {
        if (abort.signal.aborted) return
        const {turnFrameMs, direction = 1} = settings
        const turn =
          turnFrameMs === undefined
            ? undefined
            : playbackTurn(
                {stops: projection.stepEnds, travelMs: projection.baseDurationMs, stepHoldMs, endpointHoldMs},
                direction,
                turnFrameMs,
              )
        markSnapshot('ready', undefined, turn, viewport, snapshotDrawn(panes))
      })
    return () => {
      abort.abort()
      markSnapshot(undefined)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `signature` covers the pane and mode state read here, whose objects are new on every render.
  }, [
    signature,
    failure,
    renderer,
    requested,
    custom,
    resolution.notice,
    comparing,
    settings.mode,
    settings.progress,
    settings.direction,
    settings.turnFrameMs,
    settings.withheld,
  ])

  // Each pane's chip says which side it is itself (`PaneHeading`), as the Inspector's do.
  const labels = comparing
    ? {before: sideLabel(snapshot.before, settings.subjects?.before), after: sideLabel(snapshot.after, settings.subjects?.after)}
    : undefined
  return <SnapshotFrame projection={projection} settings={settings} comparing={comparing} failure={failure} labels={labels} />
}
