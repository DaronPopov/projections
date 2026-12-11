// The part of @bcoe/v8-coverage `tools test --coverage` uses; the package ships no declarations.
declare module '@bcoe/v8-coverage' {
  import type {Profiler} from 'node:inspector'

  export interface ProcessCov {
    result: Profiler.ScriptCoverage[]
  }

  /** Merges what several processes recorded, script by script and block by block, as one process would have. */
  export function mergeProcessCovs(processCovs: readonly ProcessCov[]): ProcessCov
}
