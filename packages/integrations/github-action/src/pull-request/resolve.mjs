// The pull request comparison's first job (.github/workflows/pull-request.yml), run by a workflow_run event when a
// pull request's Projections run completes. It finds that run's artifact (the merge commit's extractions) and the
// artifact of the base branch's push run of the commit the merge commit merges into, downloads both, checks they are
// what those runs should have uploaded, and installs the CLI to compare them with: the newer of the releases that
// produced them. It extracts nothing, checks nothing out and runs nothing from the pull request; its token reads
// Actions artifacts and the pull request. The render job, which has no token, gets everything it needs in one
// directory (plan.json, head/, base/, the CLI and these scripts).
import {spawnSync} from 'node:child_process'
import {appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {gitHub} from '../github.mjs'
import {unzip, writeFiles} from '../zip.mjs'
import {artifactManifest, baseRuns, cliCandidates, manifestProblem, maxArtifactBytes, mergeParents, planFile, producerTag} from './lib.mjs'

const environment = process.env
const output = (name, value) => {
  if (environment.GITHUB_OUTPUT) appendFileSync(environment.GITHUB_OUTPUT, `${name}=${value}\n`)
}
const temporary = environment.RUNNER_TEMP
if (!temporary) throw new Error('RUNNER_TEMP must be set')
const repository = environment.GITHUB_REPOSITORY ?? ''
const artifactName = environment.INPUT_ARTIFACT_NAME || 'projections'
if (!/^[\w.-]{1,100}$/u.test(artifactName)) throw new Error(`artifact-name ${JSON.stringify(artifactName)} is not an artifact name`)

/** Ends the comparison without commenting, saying why. */
function skip(reason, level = 'notice') {
  console.log(`::${level} title=Projections pull request comparison::${reason}`)
  if (environment.GITHUB_STEP_SUMMARY) appendFileSync(environment.GITHUB_STEP_SUMMARY, `### Projections\n\nNot compared: ${reason}\n`)
  output('skip', 'true')
  process.exit(0)
}

if (environment.GITHUB_EVENT_NAME !== 'workflow_run') {
  throw new Error(
    `The pull request comparison runs on workflow_run events, when a pull request's Projections run completes, not ${environment.GITHUB_EVENT_NAME}`,
  )
}
const event = JSON.parse(readFileSync(environment.GITHUB_EVENT_PATH ?? '', 'utf8'))
const run = event.workflow_run
if (run?.event !== 'pull_request') skip(`run ${run?.id} ran for a ${run?.event} event, not a pull request`)
if (run.repository?.full_name !== repository) throw new Error(`Run ${run.id} is ${run.repository?.full_name}'s, not ${repository}'s`)
const client = gitHub({api: environment.GITHUB_API_URL, repository, token: environment.GH_TOKEN})

const inputs = path.join(temporary, 'projections-pull-request-inputs')
rmSync(inputs, {recursive: true, force: true})
mkdirSync(inputs, {recursive: true})

/** Downloads run `id`'s artifact into `directory`: its manifest, or undefined when the run uploaded none. */
async function download(id, directory) {
  const artifacts = await client.list(`/actions/runs/${id}/artifacts?name=${encodeURIComponent(artifactName)}`, {key: 'artifacts'})
  const [artifact] = artifacts.filter(value => value.name === artifactName && !value.expired).toSorted((a, b) => b.id - a.id)
  if (!artifact) return undefined
  if (artifact.size_in_bytes > maxArtifactBytes) throw new Error(`Run ${id}'s ${artifactName} artifact exceeds ${maxArtifactBytes} bytes`)
  const archive = await client.download(`/actions/artifacts/${artifact.id}/zip`, maxArtifactBytes)
  rmSync(directory, {recursive: true, force: true})
  mkdirSync(directory, {recursive: true})
  writeFiles(directory, unzip(archive, maxArtifactBytes))
  const file = path.join(directory, artifactManifest)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
}

// The pull request's run: its artifact, which pull request it projected, and that the pull request is still there.
const headManifest = await download(run.id, path.join(inputs, 'head'))
if (!headManifest) skip(`run ${run.id} uploaded no ${artifactName} artifact`)
const headProblem = manifestProblem(headManifest, {kind: 'pull-request', repository, run: run.id, head: run.head_sha})
if (headProblem) skip(`run ${run.id}'s ${artifactName} artifact can't be compared: ${headProblem}`, 'warning')
const {number, revision} = headManifest.subject
const pull = await client.request(`/pulls/${number}`)
if (pull.head?.repo?.full_name !== run.head_repository?.full_name) {
  skip(`pull request #${number}'s head isn't the repository run ${run.id} ran for`, 'warning')
}
// A newer commit has been pushed: its run compares that one.
if (pull.head?.sha !== run.head_sha) skip(`pull request #${number} has moved on from ${run.head_sha.slice(0, 7)}`)

// The base: the base branch commit the merge commit merges into, as GitHub's API (not the artifact) records it.
const notes = []
let base
try {
  base = mergeParents(await client.request(`/commits/${revision}`), run.head_sha)
  if (!base) skip(`${revision.slice(0, 7)} isn't a merge commit of pull request #${number}'s head`, 'warning')
} catch (error) {
  if (![404, 422].includes(error.status)) throw error
  // GitHub has since replaced the merge commit: the run's event recorded the base it merged into.
  base = headManifest.subject.base
  notes.push(`GitHub no longer has the merge commit ${revision.slice(0, 7)}, so the base is the one the run's event named.`)
}

const branch = pull.base.ref
const runs = await client.list(`/actions/runs?head_sha=${base}&event=push`, {key: 'workflow_runs', limit: 3})
let baseManifest
let baseRun
for (const candidate of baseRuns(runs, {revision: base, branch, repository, workflowId: run.workflow_id})) {
  const manifest = await download(candidate.id, path.join(inputs, 'base'))
  if (manifest && !manifestProblem(manifest, {kind: 'push', repository, run: candidate.id, revision: base, ref: `refs/heads/${branch}`})) {
    baseManifest = manifest
    baseRun = candidate.id
    break
  }
}
const pending = runs.some(
  value => value.event === 'push' && value.head_branch === branch && value.head_sha === base && value.status !== 'completed',
)
/** Why there is no base artifact to compare with: its run is still going, or no run uploaded one. */
function missingReason() {
  if (pending) return `the base branch's run for its commit ${base.slice(0, 7)} hasn't finished.`
  return `no run of the base branch (${branch}) has uploaded a ${artifactName} artifact for its commit ${base.slice(0, 7)}.`
}
const missing = baseManifest ? undefined : missingReason()
if (!baseManifest) rmSync(path.join(inputs, 'base'), {recursive: true, force: true})

// The CLI that compares them: the newer of the two releases, else the other, else the latest.
const windows = process.platform === 'win32'
const cliDirectory = path.join(inputs, 'cli')
mkdirSync(cliDirectory, {recursive: true})
const cli = path.join(cliDirectory, windows ? 'projections.exe' : 'projections')
const {tags, skew} = cliCandidates(baseManifest, headManifest)
let version
if (environment.PROJECTIONS_TEST_CLI) {
  // Testing the comparison itself: a CLI already on the machine.
  cpSync(environment.PROJECTIONS_TEST_CLI, cli)
  version = spawnSync(cli, ['--version'], {encoding: 'utf8'}).stdout.trim()
} else {
  const install = fileURLToPath(new URL('../install.mjs', import.meta.url))
  for (const tag of tags) {
    const outputs = path.join(temporary, 'projections-install-outputs.txt')
    writeFileSync(outputs, '')
    const result = spawnSync(process.execPath, [install], {
      stdio: 'inherit',
      env: {...environment, INPUT_VERSION: tag ?? 'latest', INPUT_BUILD_FROM_SOURCE: 'false', GITHUB_OUTPUT: outputs},
    })
    if (result.status !== 0) {
      console.log(`::warning title=Projections pull request comparison::Could not install the CLI ${tag ?? 'latest'}`)
      continue
    }
    const installed = Object.fromEntries(
      readFileSync(outputs, 'utf8')
        .trim()
        .split('\n')
        .map(line => line.split(/=(.*)/su).slice(0, 2)),
    )
    cpSync(installed['cli-path'], cli)
    version = installed['cli-version']
    break
  }
  if (!version) throw new Error('No CLI release could be installed to compare the artifacts')
}
const used = String(version).replace(/^projections /u, '')
if (skew) {
  notes.push(
    `The base was projected with Projections ${producerTag(baseManifest)} and the head with ${producerTag(headManifest)}; both were compared with ${used}.`,
  )
}

// These scripts, for the render job, which checks nothing out.
cpSync(fileURLToPath(new URL('..', import.meta.url)), path.join(inputs, 'action', 'src'), {recursive: true})
const plan = {
  format: 'projections.pull-request-plan',
  version: 0,
  repository,
  number,
  head: {revision, head: run.head_sha, run: run.id, cli: producerTag(headManifest)},
  base: {revision: base, ref: branch, ...(baseRun ? {run: baseRun, cli: producerTag(baseManifest)} : {missing})},
  cli: used,
  headRenderers: environment.INPUT_HEAD_RENDERERS === 'true',
  notes,
}
writeFileSync(path.join(inputs, planFile), `${JSON.stringify(plan, null, 2)}\n`)
console.log(
  `Pull request #${number}: comparing ${base.slice(0, 7)}${baseRun ? ` (run ${baseRun})` : ' (not projected yet)'} with ${revision.slice(0, 7)} (run ${run.id}) using Projections ${used}`,
)
output('skip', 'false')
output('number', number)
output('directory', inputs)
