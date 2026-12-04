// ProjectionStage styles panes, bands, the swipe divider, and connectors inline (`.ph-` classes) and exposes
// `paneEdge` and custom properties (`--pj-pane-band-*`, `--ph-swipe-edge`, `--ph-swipe-fill`, `--ph-pane-chip-*`, …)
// for host theming. Using `!important` in a `.ph-` rule overrides those inline styles and puts the stage's layout
// geometry (gaps and gutters) out of sync with what renders. This script runs Stylelint on host stylesheets with one
// rule, projections/no-important-over-stage: Stylelint's declaration-no-important scoped to `.ph-` selectors.
import {relative} from 'node:path'
import {fileURLToPath} from 'node:url'
import stylelint from 'stylelint'

export const ruleName = 'projections/no-important-over-stage'

export const messages = stylelint.utils.ruleMessages(ruleName, {
  rejected: (property, selector) => `Unexpected !important on ${property} in ${selector}; use paneEdge or stage custom properties instead`,
})

/** The selectors of `node` and every rule it is nested in, innermost first. */
function selectors(node) {
  const found = []
  for (let parent = node.parent; parent; parent = parent.parent) if (parent.type === 'rule') found.push(parent.selector)
  return found
}

const rule = enabled => (root, result) => {
  if (!stylelint.utils.validateOptions(result, ruleName, {actual: enabled, possible: [true]}) || !enabled) return
  root.walkDecls(declaration => {
    if (!declaration.important) return
    const stage = selectors(declaration).find(selector => /\.ph-/u.test(selector))
    if (stage === undefined) return
    stylelint.utils.report({
      ruleName,
      result,
      node: declaration,
      word: declaration.raws.important ?? '!important',
      message: messages.rejected(declaration.prop, stage),
    })
  })
}
rule.ruleName = ruleName
rule.messages = messages

/** The Stylelint configuration: only the stage rule. */
export const config = {plugins: [stylelint.createPlugin(ruleName, rule)], rules: {[ruleName]: true}}

/** The hosts' stylesheets. */
export const files = ['packages/host/*/src/**/*.css']

// `node tools/scripts/check-styles.mjs [glob…]`: these hosts' stylesheets, or another host's (globs relative to the
// working directory), such as a host built on this repository's packages elsewhere.
if (import.meta.main) {
  const globs = process.argv.slice(2)
  const root = globs.length ? process.cwd() : fileURLToPath(new URL('../../', import.meta.url))
  const {results} = await stylelint.lint({files: globs.length ? globs : files, config, cwd: root})
  if (!results.length) throw new Error(`No stylesheets match ${(globs.length ? globs : files).join(' ')}`)
  const problems = results.flatMap(({source, warnings}) =>
    warnings.map(warning => `${relative(root, source)}:${warning.line}: ${warning.text}`),
  )
  if (problems.length) throw new Error(`Host stylesheets set !important over the stage:\n${problems.join('\n')}`)
  console.log(`Styles: ${results.length} host stylesheets restyle the stage without !important`)
}
