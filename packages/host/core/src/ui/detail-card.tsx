import {useEffect, useId, useState} from 'react'
import {MousePointerClick, Pin, PinOff, X} from 'lucide-react'
import {rowDetails} from '../details.js'
import {useDetailCard} from '../detail-card.js'
import {AnnotationMarker} from './annotations.js'
import {Button} from './components/button.js'
import {cn} from './lib/utils.js'
import type {DetailCardProps} from './detail-card/props.js'
import {ConnectionsSection, EvidenceSection, section} from './detail-card/sections.js'
import {Badge} from './components/badge.js'
import {statusTone} from './views.js'
import {useDetailsDocument} from '../details/documents.js'
import {DetailsDocumentView} from './detail-card/document.js'
import {DefaultDetails} from './detail-card/default.js'

const pinKey = 'projections.details.pinned'
/** PROTOTYPE: whether the details surface is pinned, remembered on this device. */
function usePinned(): [boolean, (next: boolean) => void] {
  const [pinned, setPinned] = useState(() => {
    try {
      return localStorage.getItem(pinKey) === 'true'
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(pinKey, String(pinned))
    } catch {
      // Storage is optional.
    }
  }, [pinned])
  return [pinned, setPinned]
}

/**
 * The detail card for the selection, anchored to the selected item over the stage (`useDetailCard`): what changed,
 * field by field, with the comparator's classification; where in the code, as links (`evidenceLink`) or open
 * requests (`onOpen`); and the item's connections, each selecting its item. Nothing moves when it opens. Escape, "Close
 * details" or a press outside close it; a new selection opens it again. Renders nothing while closed.
 */
export function DetailCard({
  projection: p,
  container,
  view,
  onOpen,
  evidenceLink,
  beforeLabel = 'Before',
  renderDetails,
  annotations = true,
  sheetBelow,
}: DetailCardProps) {
  const [pinned, setPinned] = usePinned()
  const document = useDetailsDocument(p.selectedRow?.id)
  const {row, active, placement, style, ref, close, select} = useDetailCard(p, {
    container,
    view,
    pinned,
    width: document ? 380 : 340,
    ...(sheetBelow === undefined ? {} : {sheetBelow}),
  })
  const id = useId()
  if (!active) return null
  const sheet = placement?.sheet ?? false
  const titleId = `${id}-title`
  const pinButton = (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="pj:h-7 pj:w-7 pj:shrink-0"
      aria-label={pinned ? 'Unpin details' : 'Pin details to the side'}
      aria-pressed={pinned}
      data-detail-pin=""
      onClick={() => setPinned(!pinned)}
    >
      {pinned ? <PinOff /> : <Pin />}
    </Button>
  )
  const closeButton = (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="pj:h-7 pj:w-7 pj:shrink-0"
      aria-label="Close details"
      onClick={() => {
        setPinned(false)
        close()
      }}
    >
      <X />
    </Button>
  )
  const frame = cn(
    'ph-detail-card pj:flex pj:min-w-0 pj:flex-col pj:overflow-auto pj:overscroll-contain pj:border pj:border-divider pj:bg-surface-raised pj:text-sm pj:text-card-foreground',
    pinned ? 'pj:shadow-sm' : 'pj:shadow-lg',
    sheet ? 'pj:rounded-t-lg' : 'pj:rounded-lg',
  )
  if (!row) {
    return (
      <aside ref={ref} className={frame} style={style} aria-labelledby={titleId} data-detail-card="" data-pinned="">
        <header className="ph-detail-card-header pj:sticky pj:top-0 pj:z-1 pj:flex pj:items-center pj:gap-2 pj:border-b pj:border-divider pj:bg-surface-header pj:py-1.5 pj:pr-1.5 pj:pl-3">
          <h3 id={titleId} className="pj:min-w-0 pj:flex-1 pj:font-semibold pj:leading-tight">
            Details
          </h3>
          {pinButton}
          {closeButton}
        </header>
        <div className="pj:flex pj:flex-col pj:items-center pj:gap-2 pj:px-4 pj:py-8 pj:text-center pj:text-xs pj:text-muted-foreground">
          <MousePointerClick aria-hidden="true" className="pj:size-5" />
          <p>Select an item to see its details here.</p>
        </div>
      </aside>
    )
  }
  const details = rowDetails(p.subject, row, p.rows)
  const comparing = p.subject.mode === 'comparison'
  const mark = annotations ? p.annotationMarks.find(item => item.id === row.id) : undefined
  return (
    <aside
      ref={ref}
      className={frame}
      style={style}
      aria-labelledby={titleId}
      data-detail-card={row.id}
      data-pinned={pinned || undefined}
      data-placement={placement ? (pinned ? 'docked' : sheet ? 'sheet' : placement.side) : undefined}
    >
      <header className="ph-detail-card-header pj:sticky pj:top-0 pj:z-1 pj:flex pj:items-start pj:gap-2 pj:border-b pj:border-divider pj:bg-surface-header pj:py-1.5 pj:pr-1.5 pj:pl-3">
        <div className="pj:flex pj:min-w-0 pj:flex-1 pj:flex-col pj:gap-0.5 pj:self-center">
          <h3
            id={titleId}
            tabIndex={-1}
            data-detail-card-title=""
            className="pj:min-w-0 pj:break-words pj:font-semibold pj:leading-tight pj:focus-visible:outline-hidden"
          >
            {row.label}
          </h3>
          <p className="pj:flex pj:flex-wrap pj:items-center pj:gap-1.5 pj:text-xs pj:text-muted-foreground">
            <span>{row.kind}</span>
            {details.parts.map(part => (
              <Badge
                key={part.label}
                variant="outline"
                className={cn('ph-change-pill pj:h-4 pj:px-1 pj:py-0 pj:text-[10px] pj:font-medium', statusTone[part.hue])}
                data-change={part.hue}
              >
                {part.label}
              </Badge>
            ))}
          </p>
        </div>
        {mark && <AnnotationMarker mark={mark} rowLabel={row.label} onActivate={p.activateAnnotation} className="pj:mt-1" />}
        {pinButton}
        {closeButton}
      </header>
      {document ? (
        <DetailsDocumentView document={document} id={id} />
      ) : (
        <DefaultDetails subject={p.subject} row={row} details={details} id={id} />
      )}
      {details.evidence.length > 0 && (
        <EvidenceSection
          details={details}
          id={id}
          comparing={comparing}
          onOpen={onOpen}
          evidenceLink={evidenceLink}
          beforeLabel={beforeLabel}
        />
      )}
      {details.connections.length > 0 && <ConnectionsSection details={details} id={id} onSelect={select} />}
      {renderDetails && p.selection && <div className={cn('ph-details-slot', section)}>{renderDetails(p.selection, p)}</div>}
    </aside>
  )
}
