// Commits this run's snapshots through the GitHub API, when the workflow opts in:
// on a push to the default branch with `snapshots-commit`, into `snapshots-path`
// so a README can embed them; on a pull request from this repository with
// `snapshots-branch`, under `pull/<number>/` on that dedicated branch, so the
// comment can show them. Commits are skipped when nothing changed. Nothing here
// runs repository code, and no Git credentials are written to disk.
import {appendFileSync, readFileSync} from 'node:fs'
import path from 'node:path'
import {commitFiles, rawUrl} from './commit.mjs'
import {gitHub} from './github.mjs'
import {snapshotIndex, snapshotTarget} from './lib.mjs'

const environment = process.env
const output = (name, value) => {
  if (environment.GITHUB_OUTPUT) appendFileSync(environment.GITHUB_OUTPUT, `${name}=${value}\n`)
}
const warn = message => console.log(`::warning title=Projections snapshots::${message}`)
const directory = environment.PROJECTIONS_SNAPSHOTS
if (!directory) throw new Error('PROJECTIONS_SNAPSHOTS must be set')
const index = JSON.parse(readFileSync(path.join(directory, snapshotIndex), 'utf8'))
const test = environment.PROJECTIONS_TEST_EVENT_PATH
const event = JSON.parse(readFileSync(test || environment.GITHUB_EVENT_PATH, 'utf8'))
const repository = environment.GITHUB_REPOSITORY ?? ''
const target = snapshotTarget(
  index.subject,
  event,
  {
    commit: environment.INPUT_SNAPSHOTS_COMMIT === 'true',
    path: environment.INPUT_SNAPSHOTS_PATH || '.github/projections/snapshots',
    branch: environment.INPUT_SNAPSHOTS_BRANCH,
    message: environment.INPUT_SNAPSHOTS_COMMIT_MESSAGE,
  },
  repository,
)
if (!target.branch) {
  console.log(`Snapshots are not committed: ${target.reason}.`)
  process.exit(0)
}

const client = gitHub({api: environment.GITHUB_API_URL, repository, token: environment.GH_TOKEN})

try {
  const files = index.snapshots.map(snapshot => ({
    name: snapshot.path,
    path: `${target.directory}/${snapshot.path}`,
    bytes: readFileSync(path.join(directory, snapshot.path)),
  }))
  const result = await commitFiles(client, {
    branch: target.branch,
    files,
    message: target.message,
    orphan: target.orphan,
    expected: target.expected,
  })
  if (result.moved) {
    warn(`${target.branch} moved on from ${target.expected.slice(0, 7)}; a later run will commit newer snapshots.`)
    process.exit(0)
  }
  if (result.changed) console.log(`Committed ${result.changed} snapshot(s) to ${target.branch} as ${result.commit.slice(0, 7)}.`)
  else console.log(`The snapshots on ${target.branch} are unchanged.`)
  const server = environment.GITHUB_SERVER_URL || 'https://github.com'
  const images = Object.fromEntries(files.map(file => [file.name, rawUrl(server, repository, result.commit, file.path)]))
  output('commit', result.commit)
  output('images', JSON.stringify(images))
} catch (error) {
  // A read-only token (pull requests from forks, or no contents: write) or a concurrent push.
  if ([403, 404, 409, 422].includes(error.status)) {
    warn(`Could not commit the snapshots (${error.message}). The workflow needs contents: write; they remain in the snapshots artifact.`)
  } else throw error
}
