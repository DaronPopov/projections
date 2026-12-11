// Edge labels as drawn (design study, #739): pills and fallback markers on their routes, and the key under a drawing.
import {labelText, type EdgeLabel, type EdgeLabelFallback, type EdgeLabelKey} from '../../graph-canvas/edge-labels.js'
import type {PlacedEdgeLabel} from '../../graph-canvas/edge-label-placement.js'
import {keyed} from '@githubnext/projections-renderer-sdk/presentation'
import {edgeLabelMetrics} from '../../constants.js'

/**
 * The placed labels (`placeEdgeLabels`), over the routes: each a pill on the stage's color, so its line breaks around
 * it, with its text muted or in its change's hue; or a fallback marker. Each fades with the relationship that carries it
 * (`opacityOf`), so a label is never more present than its line.
 */
export function EdgeLabelLayer({placed, opacityOf}: {placed: readonly PlacedEdgeLabel[]; opacityOf: (key: string) => number}) {
  if (!placed.length) return null
  return (
    <g className="pk-edge-labels" aria-hidden="true">
      {placed.map(({label, shape, box, centre}) => (
        <g
          key={label.key}
          className={`pk-edge-label pk-edge-label-${shape}`}
          opacity={opacityOf(label.key)}
          data-edge-label-of={label.key}
          data-edge-label-shape={shape}
          data-edge-label-centre={`${centre.x},${centre.y}`}
        >
          <title>{labelText(label)}</title>
          <rect className="pk-edge-label-back" x={box.x} y={box.y} width={box.width} height={box.height} rx={box.height / 2} />
          <text
            className="pk-edge-label-text"
            x={box.x + box.width / 2}
            y={box.y + box.height / 2 + edgeLabelMetrics.baseline}
            textAnchor="middle"
          >
            {shape === 'marker' ? (
              <tspan className={`pk-edge-label-${label.tone}`}>{label.marker}</tspan>
            ) : (
              keyed(label.parts, part => part.text).map(([key, part]) => (
                <tspan
                  key={key}
                  className={`pk-edge-label-${part.tone}${part.struck ? ' pk-edge-label-struck' : ''}${part.code ? ' pk-edge-label-code' : ''}`}
                >
                  {part.text}
                </tspan>
              ))
            )}
          </text>
        </g>
      ))}
    </g>
  )
}

/**
 * The key under a drawing whose labels didn't all fit: with markers, each marker's letter and the kind it stands for;
 * otherwise how many labels were left out, which their relationships' tooltips name.
 */
export function EdgeLabelKeyNote({
  placed,
  hidden,
  keys,
  fallback,
}: {
  placed: readonly PlacedEdgeLabel[]
  hidden: readonly EdgeLabel[]
  keys: readonly EdgeLabelKey[]
  fallback: EdgeLabelFallback
}) {
  const markers = placed.some(label => label.shape === 'marker')
  if (!markers && !hidden.length) return null
  const count = hidden.length
  const left = count ? `${count} edge ${count === 1 ? 'label' : 'labels'} had no room: hover an edge for its kind.` : ''
  return (
    <div className="pk-edge-label-key" role="note" data-edge-label-fallback={fallback}>
      {markers && (
        <span>
          Edge labels:{' '}
          {keys.map(({letter, name}) => (
            <span key={letter} className="pk-edge-label-key-item">
              <span className="pk-edge-label-key-letter">{letter}</span> {name}
            </span>
          ))}
        </span>
      )}
      {left && <span>{left}</span>}
    </div>
  )
}
