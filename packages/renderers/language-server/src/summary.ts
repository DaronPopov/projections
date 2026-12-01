import type {SummaryNoun, SummaryNouns} from '@githubnext/projections-renderer-kit'

const nouns: Record<string, SummaryNoun> = {
  request: {singular: 'request', plural: 'requests'},
  notification: {singular: 'notification', plural: 'notifications'},
  type: {singular: 'payload type', plural: 'payload types'},
}

/** The summary bar's words: requests, notifications and payload types; which message carries a type isn't a figure. */
export const languageServerNouns: SummaryNouns = (kind, collection) => (collection === 'entities' ? (nouns[kind] ?? false) : false)
