// Runs the Projections CLI for this workflow's pull_request or push event and
// writes the artifact directory: one document per projection and the manifest.
//
// It projects only the commit the job checked out (GITHUB_SHA: on a pull
// request, GitHub's merge commit), in place, so extractors read what the job
// installed and built. It runs no Git command and looks up no other run: what
// it produces depends only on that commit. Comparing is for consumers of the
// artifact, such as `projections compare --ci`.
import {spawnSync} from 'node:child_process'
import {appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import path from 'node:path'
import {artifactManifest, cliArguments, eventSubject, splitBatch, uploadsSarif} from './lib.mjs'
import {projectDirectory, readBundle} from './renderer-bundle.mjs'
import {failedVerifications, verificationAnnotations} from './verification.mjs'

const environment = process.env
const output = (name, value) => {
  if (environment.GITHUB_OUTPUT) appendFileSync(environment.GITHUB_OUTPUT, `${name}=${value}\n`)
}
const repo = path.resolve(environment.INPUT_WORKING_DIRECTORY || '.')
const temporary = environment.RUNNER_TEMP
const cli = environment.PROJECTIONS_CLI
if (!temporary || !cli) throw new Error('RUNNER_TEMP and PROJECTIONS_CLI must be set')

// Testing the Action itself: another event for a repository other than the workflow's.
const test = environment.PROJECTIONS_TEST_EVENT_PATH
const event = JSON.parse(readFileSync(test || environment.GITHUB_EVENT_PATH, 'utf8'))
const eventName = test ? environment.PROJECTIONS_TEST_EVENT_NAME : environment.GITHUB_EVENT_NAME
const subject = eventSubject(eventName, event, test ? environment.PROJECTIONS_TEST_REF : environment.GITHUB_REF, {
  sha: test ? environment.PROJECTIONS_TEST_SHA : environment.GITHUB_SHA,
})

const trust = environment.INPUT_TRUST === 'true'
const work = path.join(temporary, 'projections-run')
rmSync(work, {recursive: true, force: true})
mkdirSync(work, {recursive: true})
const batchPath = path.join(work, 'batch.json')
// Code scanning takes the structural verification as SARIF, when it can upload it; the annotations then leave it out.
const sarifPath = uploadsSarif(environment.INPUT_SARIF === 'true', eventName, event, environment.GITHUB_REPOSITORY)
  ? path.join(work, 'projections.sarif')
  : undefined
const args = ['-C', repo, ...cliArguments(subject, {trust, output: batchPath, sarif: sarifPath})]
console.log(`projections ${args.join(' ')}`)
const result = spawnSync(cli, args, {cwd: repo, stdio: 'inherit'})
if (result.error) throw result.error
// The CLI writes the complete batch, then exits unsuccessfully if any projection failed.
if (!existsSync(batchPath)) throw new Error(`The Projections CLI failed with exit status ${result.status} before producing a result`)

const [owner, name] = (environment.GITHUB_REPOSITORY ?? '').split('/')
const version = spawnSync(cli, ['--version'], {encoding: 'utf8'}).stdout?.trim() || 'unknown'
// Each custom renderer's built bundle, from the checkout as this job left it, so consumers draw with it.
const project = projectDirectory(repo)
const {manifest, files, warnings} = splitBatch(JSON.parse(readFileSync(batchPath, 'utf8')), {
  subject,
  trust,
  cli: version,
  action: environment.ACTION_REPOSITORY ? `${environment.ACTION_REPOSITORY}@${environment.ACTION_REF}` : undefined,
  repository: {id: Number(environment.GITHUB_REPOSITORY_ID), owner, name},
  run: {id: Number(environment.GITHUB_RUN_ID), attempt: Number(environment.GITHUB_RUN_ATTEMPT)},
  renderers: bundle => readBundle(project, bundle),
})
for (const {id, message} of warnings) console.log(`::warning title=Projection ${id}::${message}`)
const directory = path.join(temporary, 'projections-artifact')
rmSync(directory, {recursive: true, force: true})
for (const [file, bytes] of files) {
  mkdirSync(path.dirname(path.join(directory, file)), {recursive: true})
  writeFileSync(path.join(directory, file), bytes)
}
const annotate = (level, projection) => {
  for (const diagnostic of projection.diagnostics) {
    console.log(`::${level} title=Projection ${projection.id}::${diagnostic.code}: ${diagnostic.message.replaceAll(/\r?\n/gu, ' ')}`)
  }
}
const failed = manifest.projections.filter(projection => projection.status === 'error')
for (const projection of failed) annotate('error', projection)
// Its build outputs weren't produced by this job (a step that was skipped, say): reported, never a failure.
const unproduced = manifest.projections.filter(projection => projection.status === 'not-produced')
for (const projection of unproduced) annotate('warning', projection)
// Structural verification: what enforcing each projection's rules found, reported apart from extraction failures.
const verifications = new Map()
for (const projection of manifest.projections) {
  if (projection.verification?.path) {
    verifications.set(projection.id, JSON.parse(readFileSync(path.join(directory, projection.verification.path), 'utf8')))
  }
}
// The CLI writes the SARIF before the batch: a batch without it is a failure to report, not a reason to annotate instead.
if (sarifPath && !existsSync(sarifPath)) throw new Error(`sarif: true, but the Projections CLI wrote no SARIF to ${sarifPath}`)
const sarif = sarifPath ?? ''
for (const line of verificationAnnotations(manifest, verifications, {sarif: Boolean(sarif)})) console.log(line)
output('directory', directory)
output('sarif', sarif)
output('verification-failed', failedVerifications(manifest))
output('manifest', path.join(directory, artifactManifest))
output('projections', manifest.projections.length)
output('failed', failed.length)
output('not-produced', unproduced.length)
output('pull-request', subject.kind === 'pull-request' ? subject.number : '')
