/** Where the helper's options (`--only`) start in `process.argv`: after Node.js, the helper, the extractor and the checkout. */
export const HELPER_OPTIONS_START = 4

/** TypeScript's "Cannot find module '{0}' or its corresponding type declarations." */
export const TS_CANNOT_FIND_MODULE = 2307
/** TypeScript's "Cannot find module '{0}'. Did you mean to set the 'moduleResolution' option to 'nodenext'…?" */
export const TS_CANNOT_FIND_MODULE_RESOLUTION = 2792
/** TypeScript's "Could not find a declaration file for module '{0}'." */
export const TS_NO_DECLARATION_FILE = 7016
/** TypeScript's "Module '{0}' has no exported member '{1}'." */
export const TS_NO_EXPORTED_MEMBER = 2305
/** TypeScript's "Module '{0}' has no exported member '{1}'. Did you mean to use 'import {1} from {0}' instead?" */
export const TS_NO_EXPORTED_MEMBER_DEFAULT = 2614
/** TypeScript's "Module '{0}' has no exported member named '{1}'. Did you mean '{2}'?" */
export const TS_NO_EXPORTED_MEMBER_NAMED = 2724

/** The most warnings a helper reports beside an extraction, as the extractor protocol keeps (docs/contracts/extractors.md). */
export const MAX_WARNINGS = 20
