// The pull request comparison's sticky comment, and the checks the publish job makes of the index the render job
// wrote before it trusts any of it. Repository text is escaped; the body fits GitHub's limit. No dependencies.
import {branchName, commentLimit, commitSha, htmlText, markdownCode, markdownText, projectionId} from '../lib.mjs'
import {imageName, maxChangeText, themes} from './lib.mjs'

/** Starts the sticky comment, so a later run finds and updates it; the Action's own `comment` input uses another. */
export const comparisonMarker = '<!-- projections:pull-request-comparison -->'
/** The most projections an index lists: every projection either side's artifact (at most 60 each) has. */
const maxIndexed = 120
const statuses = new Set(['changed', 'unchanged', 'added', 'removed', 'redefined', 'failed', 'not-produced', 'unavailable', 'error'])

/**
 * Checks an index the render job wrote before the publish job trusts any of it, throwing on anything unexpected.
 * The render job runs no pull request code unless head-renderers opts in, but a renderer is code all the same.
 */
export function checkIndex(index) {
  const fail = why => {
    throw new Error(`The comparison index is invalid: ${why}`)
  }
  if (index?.format !== 'projections.pull-request-comparison' || index.version !== 0) fail('wrong format')
  if (!/^[\w.-]+\/[\w.-]+$/u.test(index.repository ?? '')) fail('no repository')
  if (!Number.isSafeInteger(index.number) || index.number < 1) fail('no pull request number')
  if (!commitSha.test(index.head?.revision ?? '') || !commitSha.test(index.head?.head ?? '')) fail('no head')
  if (!commitSha.test(index.base?.revision ?? '')) fail('no base')
  if (typeof index.base.ref !== 'string' || !index.base.ref) fail('no base branch')
  if (!Array.isArray(index.projections) || index.projections.length > maxIndexed) fail('no projections')
  for (const projection of index.projections) {
    if (!projectionId.test(projection?.id ?? '')) fail('a projection ID is invalid')
    if (!statuses.has(projection.status)) fail(`${projection.id} has status ${projection.status}`)
    for (const image of projection.images ?? []) {
      if (
        !themes.includes(image.theme) ||
        image.path !== imageName(projection.id, image.theme) ||
        !/^[0-9a-f]{64}$/u.test(image.sha256 ?? '')
      ) {
        fail(`${projection.id} lists an invalid image`)
      }
    }
  }
  return index
}

/** Where the images go on the snapshots branch: `pull/<number>/compare/`. Throws for a branch the pull request uses. */
export function imageDirectory(branch, index, defaultBranch) {
  if (!branchName.test(branch)) throw new Error(`snapshots-branch ${JSON.stringify(branch)} is not a valid branch name`)
  if ([index.base.ref, defaultBranch].includes(branch)) {
    throw new Error('snapshots-branch must be a dedicated branch, not the base or default branch')
  }
  return `pull/${index.number}/compare`
}

const short = sha => markdownCode(String(sha).slice(0, 7))
const plural = (number, one, many) => `${number} ${number === 1 ? one : many}`
const attribute = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
/** A fenced code block holding any text: its fence is longer than any run of backticks in it. */
function fenced(text) {
  const fence = '`'.repeat(Math.max(3, ...(text.match(/\x60+/gu) ?? []).map(run => run.length + 1)))
  return [`${fence}text`, text, fence]
}

/** How many items a changed projection adds, removes and modifies, as a sentence. */
function countsLine(counts) {
  const parts = [
    counts?.added ? `${counts.added} added` : '',
    counts?.removed ? `${counts.removed} removed` : '',
    counts?.modified ? `${counts.modified} modified` : '',
  ].filter(Boolean)
  return parts.length ? `${parts.join(', ')}.` : 'Changed.'
}

/** What one projection's heading says happened to it. */
const resultLines = {
  changed: projection => countsLine(projection.counts),
  added: () => 'New in this pull request.',
  removed: () => 'This pull request removes it.',
  redefined: () => "This pull request changes the projection's definition, so its two extractions don't compare; this is the head alone.",
  failed: projection => `It fails at the head: ${markdownText(projection.message ?? 'see the workflow run')}`,
  error: projection => `It couldn't be compared: ${markdownText(projection.message ?? 'see the workflow run')}`,
}

/** How the table of projections the comment doesn't show describes each. */
const tableResult = {
  changed: 'changed',
  unchanged: 'unchanged',
  added: 'new',
  removed: 'removed',
  redefined: 'definition changed',
  failed: 'failed at the head',
  'not-produced': 'not produced at the head',
  unavailable: 'not extracted at the base',
  error: "couldn't be compared",
}

/** A projection's images: light, switching to dark with the reader's theme, linked to the full-size light image. */
function picture(projection, images) {
  const url = theme => images?.[imageName(projection.id, theme)]
  if (!url('light')) return []
  const alt = `${projection.title ?? projection.id}: ${projection.status === 'changed' ? 'what this pull request changes' : 'at the head'}`
  const dark = url('dark') ? `<source media="(prefers-color-scheme: dark)" srcset="${attribute(url('dark'))}">` : ''
  return [
    '',
    `<a href="${attribute(url('light'))}"><picture>${dark}<img src="${attribute(url('light'))}" alt="${attribute(alt)}"></picture></a>`,
  ]
}

/**
 * The sticky comment: each projection the pull request affects, with its images where they were published (else a
 * link to the artifact holding them) and the CLI's list of its changes, then a table of the rest. Repository text is
 * escaped; everything fits GitHub's limit.
 * @param {any} index The render job's index (checkIndex).
 * @param {{images?: Record<string, string>, artifactUrl?: string, runUrl?: string, server?: string, limit?: number}} [options]
 */
export function comparisonComment(index, {images, artifactUrl, runUrl, server = 'https://github.com', limit = commentLimit} = {}) {
  const commit = sha => `[${short(sha)}](${server}/${index.repository}/commit/${sha})`
  const run = id => (id ? ` ([run](${server}/${index.repository}/actions/runs/${id}))` : '')
  const shown = index.projections.filter(projection => projection.notable)
  const rest = index.projections.filter(projection => !projection.notable)
  const head = [comparisonMarker, '### Projections', '']
  if (index.base.missing) {
    head.push(
      `This pull request can't be compared yet: ${markdownText(index.base.missing)} Projections compares the artifacts CI uploads and never extracts the base itself; this comment updates when the pull request's workflow next completes.`,
    )
  } else if (shown.length) {
    head.push(
      `This pull request affects ${plural(shown.length, 'projection', 'projections')}: ${shown.map(projection => markdownCode(projection.id)).join(', ')}.`,
    )
  } else head.push('This pull request changes no projection.')
  const withImages = shown.filter(projection => projection.images?.length)
  const published = withImages.every(projection => images?.[imageName(projection.id, 'light')])
  if (withImages.length && !published && artifactUrl) head.push('', `The images are in the [comparison artifact](${artifactUrl}).`)

  const sections = shown.map(projection => {
    const title = projection.title
      ? `${htmlText(projection.title)} (<code>${htmlText(projection.id)}</code>)`
      : `<code>${htmlText(projection.id)}</code>`
    const block = [
      '',
      `#### ${title}`,
      '',
      resultLines[projection.status]?.(projection) ?? '',
      ...picture(projection, published ? images : undefined),
    ]
    const notes = (projection.notes ?? []).map(note => `> ${markdownText(note)}`)
    if (notes.length) block.push('', ...notes)
    const details = projection.text
      ? ['', '<details><summary>Changes</summary>', '', ...fenced(String(projection.text).slice(0, maxChangeText)), '', '</details>']
      : []
    return {block, details}
  })
  const table = rest.length
    ? [
        '',
        `<details><summary>${plural(rest.length, 'other projection', 'other projections')}</summary>`,
        '',
        '| Projection | Result |',
        '| --- | --- |',
        ...rest.map(projection => `| ${markdownCode(projection.id)} | ${tableResult[projection.status]} |`),
        '',
        '</details>',
      ]
    : []
  const notes = (index.notes ?? []).map(note => `> ${markdownText(note)}`)
  const tail = [
    ...(notes.length ? ['', ...notes] : []),
    '',
    `<sub>Compared ${commit(index.base.revision)}${run(index.base.run)}, the base branch commit, with ${commit(index.head.revision)}${run(index.head.run)}, the merge commit of head ${short(index.head.head)}${index.cli ? `, using Projections ${markdownText(index.cli)}` : ''}.${runUrl ? ` [Comparison run](${runUrl}).` : ''}</sub>`,
  ]
  // A projection's change list goes first when the comment would be too long, then whole projections.
  const size = lines => lines.join('\n').length + 1
  let budget = limit - size(head) - size(table) - size(tail) - 200
  const body = []
  let omitted = 0
  for (const {block, details} of sections) {
    if (size(block) + size(details) <= budget) {
      body.push(...block, ...details)
      budget -= size(block) + size(details)
    } else if (size(block) <= budget) {
      body.push(...block)
      budget -= size(block)
    } else omitted++
  }
  if (omitted) body.push('', `${plural(omitted, 'more projection', 'more projections')} didn't fit here; see the comparison artifact.`)
  return [...head, ...body, ...table, ...tail].join('\n')
}
