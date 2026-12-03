import {useCallback, useEffect, useMemo, useRef, type ComponentType, type KeyboardEvent} from 'react'
import {interactionCapabilities} from '@githubnext/projections-renderer-sdk/interactions'
import {useRenderer} from '@githubnext/projections-renderer-sdk/react'
import {RendererBoundary} from '../components.js'
import {LegendContext} from '../legend-context.js'
import {useDocumentModel, useTimeline} from './document.js'
import {
  ContentAspect,
  FrameFill,
  FrameSizing,
  FrameViewport,
  PaintGate,
  Selectable,
  StageCover,
  StageInset,
  StageMaxHeight,
  stageInsetOf,
  StageInsetBottom,
  StageInsetTop,
} from './frame.js'
import {useStageCoverOf} from './cover.js'
import type {MountOptions, RendererProps} from './props.js'
import {
  useAspectReport,
  useDeclaredControls,
  useFrameFillReport,
  useLegendReport,
  usePaintAcknowledgement,
  useStepsReport,
} from './reports.js'
import {focusedIds, focusRequest} from '../../focus.js'
import type {ComparisonModel} from '../../model.js'
import {partOwners} from '../../scope-filter.js'
import {useScopeView} from './scope.js'
import {useHostFilter, useOpeningReveal} from './focus.js'
import {useSelection} from './selection.js'
import {useSummaryReport} from './summary.js'

const ignoreSelect = () => undefined

/** Connects a kit renderer component to its host through the renderer frame protocol. */
export function KitRenderer({component: Renderer, options}: {component: ComponentType<RendererProps>; options: MountOptions}) {
  const interactive = options.interactions !== false
  const listeners = useRef(new Set<(id: string) => void>())
  // The kit reads a change's context (`changesScope`), so its renderers are sent it.
  const capabilities = {
    context: true,
    ...(interactive ? interactionCapabilities : {}),
    // A renderer that says how the Changes scope reaches it honors the scope the filter carries.
    ...(interactive && options.scope ? {changesScope: true} : {}),
    ...options.capabilities,
    ...(options.controls ? {controls: [...options.controls]} : {}),
  }
  const renderer = useRenderer({
    capabilities,
    ...(options.accepts ? {accepts: options.accepts} : {}),
    acknowledge: false,
    onAction: id => {
      for (const listener of listeners.current) listener(id)
    },
  })
  const onAction = useCallback((listener: (id: string) => void) => {
    listeners.current.add(listener)
    return () => {
      listeners.current.delete(listener)
    }
  }, [])
  const {client, init, selection, selectionVersion} = renderer
  const {controls, declareControls, setControl} = useDeclaredControls(client, options.controls, renderer.options)
  const hold = usePaintAcknowledgement(client, init, renderer.progress)
  const root = useRef<HTMLDivElement>(null)
  const {filling, fill} = useFrameFillReport(client, root)
  const reportAspect = useAspectReport(client)
  const model = useDocumentModel(init)
  const resolved = model && !(model.model instanceof Error) ? model.model : undefined
  const owners = useMemo(() => partOwners(resolved), [resolved])
  const partOf = useCallback((id: string) => owners.get(id), [owners])
  // In a view where nothing can be selected (the host says so for every pane alike), clicks and hover select nothing.
  const selectable = (renderer.environment ?? init)?.selectable !== false
  const selecting = useSelection(client, {selection, selectionVersion}, root, interactive, partOf, selectable)
  const selected = selectable ? selecting.selected : null
  const {setSelection} = selecting
  const onSelect = selectable ? selecting.onSelect : ignoreSelect
  const onOpen = useCallback((path: string, line?: number) => client?.open(path, line), [client])
  const onError = useCallback((message: string) => client?.error(message), [client])
  const requestDocument = useCallback(
    (name: string) => client?.requestDocument(name) ?? Promise.reject(new Error('The renderer is not connected')),
    [client],
  )
  const reportLegend = useLegendReport(client)
  const reportSteps = useStepsReport(client)
  const declareNouns = useSummaryReport(client, init, options, onError, {
    model: model && model.init === init ? model.model : undefined,
    controls,
  })
  const pane = renderer.environment ? renderer.environment.pane : init?.pane
  const environment = useMemo(() => {
    const source = renderer.environment ?? init
    if (!source) return undefined
    const {theme, reducedMotion, locale, pane: sourcePane, sizing, selectable: sourceSelectable} = source
    return {
      theme,
      reducedMotion,
      locale,
      ...(sourcePane ? {pane: sourcePane} : {}),
      ...(sizing ? {sizing} : {}),
      ...(sourceSelectable === false ? {selectable: false} : {}),
    }
  }, [renderer.environment, init])
  const sizing = renderer.environment ? renderer.environment.sizing : init?.sizing
  const tokens = (renderer.environment ?? init)?.theme.tokens
  const stageInset = stageInsetOf(tokens)
  const stageInsetTop = stageInsetOf(tokens, 'stage-inset-top')
  const stageInsetBottom = stageInsetOf(tokens, 'stage-inset-bottom')
  const stageMaxHeight = tokens?.['stage-max-height']
  const stageCover = useStageCoverOf(tokens?.['stage-cover'])
  const automatic = (options.steps ?? 'schedule') === 'schedule'
  const filter = useHostFilter(renderer.filter)
  const {scope, document} = useScopeView(resolved, filter, model, options.scope, init?.projection.renderer)
  const {comparing, diff, position, schedule, highlighting, emphasis} = useTimeline(
    init,
    document,
    {progress: renderer.progress, pane},
    automatic,
    reportSteps,
  )
  useEffect(() => {
    if (model?.model instanceof Error) onError(model.model.message)
  }, [model, onError])
  // PROTOTYPE: the selected item's details document, for the host's details surface.
  const describe = options.details
  const detailsComparing = init?.mode === 'comparison'
  useEffect(() => {
    if (!client || !describe || !resolved || selected === null) return
    let described = null
    try {
      described = describe({id: selected, model: resolved, comparing: detailsComparing})
    } catch (error) {
      onError(`The renderer's details failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    client.details(selected, described)
  }, [client, describe, resolved, selected, detailsComparing, onError])
  const focus = useMemo(() => focusRequest(init, filter), [init, filter])
  const focused = useMemo(() => focusedIds(resolved, focus, diff), [resolved, focus, diff])
  useOpeningReveal(root, focused, resolved)

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || selected === null) return
    if (event.target instanceof Element && event.target.closest('input, select, textarea')) return
    setSelection(null)
  }
  const content = () => {
    if (renderer.failure) return <Failure title="Renderer not connected" message={renderer.failure} />
    if (!init || !model) return <div className="pk-waiting" aria-busy="true" />
    if (model.model instanceof Error) return <Failure title="This comparison could not be presented" message={model.model.message} />
    return (
      <ContentAspect value={reportAspect}>
        <FrameFill value={fill}>
          <FrameSizing value={sizing}>
            <FrameViewport value={renderer.viewport}>
              <StageInset value={stageInset}>
                <StageCover value={stageCover}>
                  <StageMaxHeight value={stageMaxHeight}>
                    <PaintGate value={hold}>
                      <RendererBoundary resetKey={init} onError={onError}>
                        <LegendContext value={reportLegend}>
                          <Renderer
                            init={init}
                            model={document!.model as ComparisonModel}
                            comparing={comparing}
                            diff={diff}
                            comparisonMode={init.mode === 'comparison' ? init.comparisonMode : undefined}
                            pane={pane}
                            focusRequest={focus}
                            scope={scope}
                            filtered={filter !== undefined}
                            progress={position.progress}
                            highlighting={highlighting}
                            emphasis={emphasis}
                            direction={position.direction}
                            schedule={schedule}
                            rendererName={init.projection.renderer}
                            selectedId={selected}
                            hoveredId={renderer.hovered}
                            onSelect={onSelect}
                            onOpen={onOpen}
                            reportSteps={reportSteps}
                            controls={controls}
                            declareControls={declareControls}
                            setControl={setControl}
                            onAction={onAction}
                            reportLegend={reportLegend}
                            declareNouns={declareNouns}
                            options={renderer.options}
                            viewport={renderer.viewport}
                            reducedMotion={renderer.environment?.reducedMotion ?? init.reducedMotion}
                            locale={renderer.environment?.locale ?? init.locale}
                            colorMode={renderer.environment?.theme.colorMode ?? init.theme.colorMode}
                            environment={environment!}
                            requestDocument={requestDocument}
                          />
                        </LegendContext>
                      </RendererBoundary>
                    </PaintGate>
                  </StageMaxHeight>
                </StageCover>
              </StageInset>
            </FrameViewport>
          </FrameSizing>
        </FrameFill>
      </ContentAspect>
    )
  }
  return (
    <div
      ref={root}
      role="presentation"
      className="pk"
      data-renderer={options.name}
      data-fill={filling ? '' : undefined}
      data-mode={init?.mode}
      data-comparison-mode={diff ? 'diff' : undefined}
      data-progress={init ? position.progress : undefined}
      data-highlighting={init ? position.highlighting : undefined}
      data-scope={scope ? 'changes' : undefined}
      data-reduced-motion={renderer.environment?.reducedMotion ? 'true' : undefined}
      data-selectable={selectable ? undefined : 'false'}
      onKeyDown={onKeyDown}
    >
      <StageInsetTop value={stageInsetTop}>
        <StageInsetBottom value={stageInsetBottom}>
          <Selectable value={selectable}>{content()}</Selectable>
        </StageInsetBottom>
      </StageInsetTop>
    </div>
  )
}

function Failure({title, message}: {title: string; message: string}) {
  return (
    <div role="alert" className="error-state">
      <h3>{title}</h3>
      <p>{message}</p>
    </div>
  )
}
