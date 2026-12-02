// A card's header, by role: its kind above, its name as the title, then a muted line of what sums it up.
import type {ReactNode} from 'react'

/** The card's label: the kind (muted, small) above the title, as the graph's cards draw kind over name. */
export function Title({kind, children}: {kind: string; children: ReactNode}) {
  return (
    <>
      <span className="gha-kind">{kind}</span>
      <span className="gha-title">{children}</span>
    </>
  )
}

/** What sums the card up, under its title, each part after a middot: `6 runs · fail-fast off · times out after 40 min`. */
export function Subtitle({parts}: {parts: readonly {key: string; node: ReactNode}[]}) {
  if (!parts.length) return null
  return (
    <p className="gha-subtitle">
      {parts.map(part => (
        <span key={part.key} className="gha-subtitle-part">
          {part.node}
        </span>
      ))}
    </p>
  )
}
