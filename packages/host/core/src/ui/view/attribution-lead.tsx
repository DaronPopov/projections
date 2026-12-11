import {TriangleAlert} from 'lucide-react'
import {Alert, AlertDescription} from '../components/alert.js'
import {cn} from '../lib/utils.js'
import {Notices} from './notices.js'

/**
 * What a comparison's view leads with when what produced its extractions differs besides the code
 * (`viewAttributionLead`): a band like the notices' (`className`), before them, with a caution sign and in the text
 * colour rather than the notices' muted one, since it qualifies every change the view shows.
 */
export function AttributionLead({lead, className}: {lead: string | undefined; className?: string}) {
  if (!lead) return null
  return (
    <Alert role="note" aria-label="Not only the code changed" className={cn('ph-attribution', className)}>
      <TriangleAlert className="pj:h-4 pj:w-4" />
      <AlertDescription className="pj:text-foreground">
        <Notices notices={[lead]} />
      </AlertDescription>
    </Alert>
  )
}
