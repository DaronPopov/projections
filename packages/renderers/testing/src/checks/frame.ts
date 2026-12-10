// The checks of what a renderer draws in its frame: legend, summary, layout, insets, opening and identifiers.
import type {Checks} from './support.js'
import {contentChecks} from './frame/content.js'
import {drawnChecks} from './frame/drawn.js'
import {insetChecks} from './frame/insets.js'
import {openingChecks} from './frame/opening.js'
import {routeChecks} from './frame/routes.js'
import {summaryChecks} from './frame/summary.js'
import {statusRoomChecks} from './frame/status-room.js'
import {cardInsetChecks} from './frame/card-insets.js'

export const frameChecks: Pick<
  Checks,
  | 'legend'
  | 'summary'
  | 'phone-overflow'
  | 'stage-overflow'
  | 'relationships'
  | 'content-top'
  | 'stage-insets'
  | 'opens-fitted'
  | 'identifiers'
  | 'extraction-status'
  | 'card-insets'
  | 'link-routes'
  | 'drawn-reported'
  | 'link-craft'
  | 'link-shape'
> = {
  ...contentChecks,
  ...drawnChecks,
  ...insetChecks,
  ...summaryChecks,
  ...openingChecks,
  ...routeChecks,
  ...statusRoomChecks,
  ...cardInsetChecks,
}
