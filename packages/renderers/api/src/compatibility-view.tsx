import type {Entity} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {isAnnounced, isDrawn, plainProse, statusParts} from '@githubnext/projections-renderer-kit'
import {ChangeFooter, Icon, Prose} from '@githubnext/projections-renderer-kit/react'
import {compatibilityLabels, reasonText, type Classified, type Compatibility} from './compatibility.js'

/** A level as its icon and word. */
function Level({classified}: {classified: Classified}) {
  const {icon, label} = compatibilityLabels[classified.level]
  return (
    <>
      <Icon name={icon} />
      <span className="pk-label">{label}</span>
    </>
  )
}

/**
 * The reserved footer of a row in a classified comparison: the kit footer's
 * change status (Modified), in a cell as wide as the longest status, then
 * the compatibility (Breaking), each an icon and a word, both fading with the change's emphasis.
 * At zero emphasis it is exactly the kit's empty footer. The reason is the
 * compatibility's tooltip; the diff also shows it under the signature, and
 * side by side it is read to assistive technology here.
 */
export function CompatibilityFooter({
  row,
  emphasis,
  classified,
  diff,
}: {
  row: EntityChange<Entity>
  emphasis: number
  classified: Classified | undefined
  diff: boolean
}) {
  const hidden = !isAnnounced(emphasis)
  const stated = isDrawn(emphasis) && statusParts(row).length > 0
  // While it states a status, the status takes a cell of one width, so compatibility lines up in a column.
  return (
    <ChangeFooter
      className={stated ? 'api-declaration-footer api-classified-footer' : 'api-declaration-footer'}
      change={row}
      emphasis={emphasis}
    >
      {stated && classified && (
        <span
          className={`api-compatibility ${classified.level}`}
          data-compatibility={classified.level}
          style={{opacity: Math.min(1, emphasis)}}
          aria-hidden={hidden}
          title={plainProse(reasonText(classified))}
        >
          <Level classified={classified} />
          {!diff && <span className="sr-only">: {plainProse(reasonText(classified))}</span>}
        </span>
      )}
    </ChangeFooter>
  )
}

/**
 * The classification's notices: caveats that qualify every level, such as rules that couldn't apply. The host's
 * summary bar counts the changes at each level, with the rules that classified them.
 */
export function CompatibilityNotices({compatibility}: {compatibility: Compatibility}) {
  if (!compatibility.notices.length) return null
  return (
    <div className="api-compatibility-notices" data-projections-content="">
      {compatibility.notices.map(notice => (
        <p key={notice} className="api-compatibility-notice">
          <Prose>{notice}</Prose>
        </p>
      ))}
    </div>
  )
}
