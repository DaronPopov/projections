// The check that nothing a renderer draws in the Changes scope is counted hidden: what it draws beyond the scope is in
// its `scope` report, which the host subtracts from its hidden count.
import {changeContext, presentComparison, scopeRows} from '@githubnext/projections-renderer-sdk/presentation'
import type {FilterPayload} from '@githubnext/projections-renderer-sdk/protocol'
import {Skip, limit, type Checks} from '../support.js'
import {namedItems} from '../../constants.js'
import {presentations} from './header-counts.js'

/** The host's Changes scope, as it sends it before it knows the IDs: the renderer takes the changes and their context. */
const changesOnly: FilterPayload = {query: '', changesOnly: true, ids: null}

export const scopeHiddenChecks: Pick<Checks, 'scope-hidden'> = {
  async 'scope-hidden'(driver, subject, {modes}) {
    if (subject.mode !== 'comparison') throw new Skip('A single extraction has no Changes scope.')
    const presented = presentComparison(subject.before, subject.after, subject.comparison)
    const rows = new Set([...presented.entities, ...presented.relationships].map(row => row.id))
    const {shown: inScope, changes} = changeContext(scopeRows(presented), {before: subject.before, after: subject.after})
    if (!changes.size) throw new Skip('The comparison has no changes, so the Changes scope shows nothing.')
    const failures: string[] = []
    // The diff draws both revisions' items, each folded alike from the union, so it shows every row a pane keeps: only
    // a renderer without one is checked in each of its presentations.
    const shown = presentations(subject, modes)
    const checked = modes.includes('diff') ? shown.slice(0, 1) : shown
    for (const {where, options} of checked) {
      const loaded = await driver.load(subject, {...options, filter: changesOnly})
      if (!loaded.capabilities?.changesScope) {
        throw new Skip('The renderer ignores the Changes scope (no `changesScope`), so it hides nothing.')
      }
      await driver.measure('settle')
      // The report follows the paint it was made for, in a microtask: read it once the presentation has settled.
      const reported = new Set((await driver.state()).scopeContext ?? [])
      const drawn = (await driver.measure<string[]>('entities')).filter(id => rows.has(id) && !inScope.has(id) && !reported.has(id))
      if (!drawn.length) continue
      const them = drawn.length === 1 ? 'it' : 'them'
      const items = `${drawn.slice(0, namedItems).join(', ')}${drawn.length > namedItems ? ', …' : ''}`
      failures.push(
        `${where}, in the Changes scope, the renderer draws ${drawn.length} ${drawn.length === 1 ? 'item' : 'items'} the scope leaves out ` +
          `without reporting ${them} (its \`scope\` message), so the host counts ${them} hidden: ${items}. ` +
          'A list that keeps a lone item between two changes rather than folding it reports it with ' +
          "useScopeKept(scope, keptBeyondScope(entries, idOf, scope.shown)); the kit's DataTable and useFolds do.",
      )
      if (failures.length >= limit) break
    }
    return failures
  },
}
