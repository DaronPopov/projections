// The pull request comparison's publish job (.github/workflows/pull-request.yml): with the render job's images and
// comparison.json only, it commits the images to the snapshots branch under pull/<number>/compare/ (else links the
// artifact holding them), then creates or updates the one sticky comment, or deletes it when the pull request changes
// no projection. It checks nothing out and runs nothing from the pull request, and it does nothing for a run the pull
// request has since moved on from.
import {appendFileSync, readFileSync, statSync} from 'node:fs'
import path from 'node:path'
import {commitFiles, rawUrl} from '../commit.mjs'
import {gitHub} from '../github.mjs'
import {sha256} from '../lib.mjs'
import {checkIndex, comparisonComment, comparisonMarker, imageDirectory} from './comment.mjs'
import {comparisonIndex, maxImageBytes, notable} from './lib.mjs'

const environment = process.env
const directory = environment.PROJECTIONS_COMPARISON
if (!directory) throw new Error('PROJECTIONS_COMPARISON must be set')
const repository = environment.GITHUB_REPOSITORY ?? ''
const server = environment.GITHUB_SERVER_URL || 'https://github.com'
const warn = message => console.log(`::warning title=Projections pull request comparison::${message}`)
const index = checkIndex(JSON.parse(readFileSync(path.join(directory, comparisonIndex), 'utf8')))
if (index.repository !== repository) throw new Error(`The comparison is ${index.repository}'s, not ${repository}'s`)
const event = JSON.parse(readFileSync(environment.GITHUB_EVENT_PATH ?? '', 'utf8'))
if (event.workflow_run?.head_sha !== index.head.head) throw new Error("The comparison isn't of the run this workflow ran for")
const client = gitHub({api: environment.GITHUB_API_URL, repository, token: environment.GH_TOKEN})

const pull = await client.request(`/pulls/${index.number}`)
if (pull.head?.sha !== index.head.head) {
  console.log(`Pull request #${index.number} has moved on from ${index.head.head.slice(0, 7)}; its newer run comments.`)
  process.exit(0)
}

/** The sticky comment an earlier run left, if any. */
async function existing() {
  const comments = await client.list(`/issues/${index.number}/comments`, {limit: 30})
  return comments.find(comment => comment.user?.type === 'Bot' && comment.body?.startsWith(comparisonMarker))
}

/** The images, committed to the snapshots branch: their raw URLs, or undefined when they stay in the artifact. */
async function publishImages() {
  const branch = environment.INPUT_SNAPSHOTS_BRANCH ?? ''
  const listed = index.projections.flatMap(projection => projection.images ?? [])
  if (!branch || !listed.length) return undefined
  const target = imageDirectory(branch, index, event.repository?.default_branch)
  const files = []
  for (const image of listed) {
    const file = path.join(directory, image.path)
    if (statSync(file).size > maxImageBytes) {
      warn(`${image.path} exceeds ${maxImageBytes} bytes; the images stay in the artifact.`)
      return undefined
    }
    const bytes = readFileSync(file)
    if (!bytes.subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')) || sha256(bytes) !== image.sha256) {
      throw new Error(`${image.path} isn't the PNG the comparison lists`)
    }
    files.push({name: image.path, path: `${target}/${image.path}`, bytes})
  }
  try {
    const result = await commitFiles(client, {branch, files, message: `Projections comparison for #${index.number}`, orphan: true})
    console.log(
      result.changed
        ? `Committed ${result.changed} image(s) to ${branch} as ${result.commit.slice(0, 7)}.`
        : `The images on ${branch} are unchanged.`,
    )
    return Object.fromEntries(files.map(file => [file.name, rawUrl(server, repository, result.commit, file.path)]))
  } catch (error) {
    // No contents: write, or a concurrent push: the comment links the artifact instead.
    if ([403, 404, 409, 422].includes(error.status)) {
      warn(`Could not commit the images (${error.message}); the comment links the artifact. The workflow needs contents: write.`)
      return undefined
    }
    throw error
  }
}

try {
  const comment = await existing()
  if (!notable(index)) {
    if (comment) await client.request(`/issues/comments/${comment.id}`, {method: 'DELETE'})
    console.log(`Pull request #${index.number} changes no projection${comment ? '; deleted the comment' : ''}.`)
    process.exit(0)
  }
  const images = await publishImages()
  const runUrl = `${server}/${repository}/actions/runs/${environment.GITHUB_RUN_ID}`
  const body = comparisonComment(index, {images, artifactUrl: environment.PROJECTIONS_ARTIFACT_URL || undefined, runUrl, server})
  // The job's summary shows it too, so a run that can't comment still shows what it found.
  if (environment.GITHUB_STEP_SUMMARY) appendFileSync(environment.GITHUB_STEP_SUMMARY, `${body.slice(comparisonMarker.length + 1)}\n`)
  const payload = JSON.stringify({body})
  if (comment) await client.request(`/issues/comments/${comment.id}`, {method: 'PATCH', body: payload})
  else await client.request(`/issues/${index.number}/comments`, {method: 'POST', body: payload})
  console.log(`${comment ? 'Updated' : 'Created'} the comment on pull request #${index.number}.`)
} catch (error) {
  if (error.status === 403 || error.status === 404) {
    warn(`Could not comment (${error.message}). The workflow needs pull-requests: write.`)
  } else throw error
}
