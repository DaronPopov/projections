// The kit's drawing policies that renderers share but authors don't: internal to the built-in renderers. The
// `/policy` entry isn't part of `@githubnext/projections-sdk`, which re-exports the kit's root and `/react` only.
export {presenceOpacity, presenceStatus, type PresenceStatus} from './policy/presence.js'
export {onSide, sideOf, statusOnSide, type ComparisonSide, type Revisions} from './policy/sides.js'
