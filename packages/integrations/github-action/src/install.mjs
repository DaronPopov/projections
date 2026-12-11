// Installs the Projections CLI for the runner: a verified release asset, a source build, or one an earlier step installed.
import {spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs'
import path from 'node:path'
import {githubOutput, sha256} from './lib.mjs'
import {
  attestationBundles,
  attestationIdentityProblem,
  bundleAsset,
  expectedDigest,
  isMajorTag,
  isRepositoryId,
  isRepositoryName,
  lastReleaseWithoutBundle,
  latestReleaseUrl,
  latestTagFromRedirect,
  listedReleases,
  majorFromCheckout,
  newestInMajor,
  predatesBundles,
  projectionsRepositoryId,
  releaseAsset,
  releaseDownloadUrl,
  releaseHost,
  releaseSignerIdentity,
  releaseSignerWorkflow,
  releaseTag,
  tokenlessReason,
} from './release.mjs'
import {ghEnvironment, tool} from './tools.mjs'

// The most releases a major tag is resolved among, as `gh release list --limit` takes it.
const releaseListLimit = 1000
// Releases (and attestations) per page of the REST API: its maximum.
const perPage = 100
// Attempts curl makes at a transient failure of a request without a token.
const retries = 3
// Seconds curl waits to connect before a request without a token fails, so an unreachable host fails the step quickly.
const connectTimeoutSeconds = 30
// Seconds one request without a token may take in all, the CLI's download included, so a stalled one can't hang the job.
const requestTimeoutSeconds = 600
// Identifies the Action's requests without a token to github.com.
const userAgent = 'githubnext-projections-action'
// Every variable gh reads a token from. None reaches gh when the install runs without a token.
const tokenVariables = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']
const temporary = process.env.RUNNER_TEMP
if (!temporary) throw new Error('RUNNER_TEMP is not set; run this inside GitHub Actions')

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {stdio: 'inherit', ...options})
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${path.basename(command)} ${args[0]} failed with exit status ${result.status}`)
  return result
}
function output(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, githubOutput(name, value, `ghadelimiter_${randomUUID()}`))
}
/** Runs gh with the job's token for github.com, in `ghEnvironment`, from `RUNNER_TEMP`. */
const ghWithToken = (args, options = {}) =>
  run(tool('gh'), args, {
    cwd: temporary,
    env: ghEnvironment({host: releaseHost, temporary, token: process.env.GH_TOKEN}),
    ...options,
  })
/**
 * Fails an install without a token, naming what works instead, for example where the job can't reach github.com. The
 * install never falls back to an unverified CLI.
 */
function tokenlessFailure(what, reason) {
  return new Error(
    `Couldn't ${what} without a token: ${reason}. The Action never installs an unverified CLI. ` +
      `Either let the job reach ${releaseHost}, api.${releaseHost} and Sigstore's trust roots, set build-from-source: true, ` +
      `or install and verify the CLI in an earlier step and pass its path as cli-path. A refused or rate-limited request can also be rerun later.`,
  )
}
/** Runs `step`, turning its failure into `tokenlessFailure(what, …)`. */
async function tokenless(what, step) {
  try {
    return await step()
  } catch (error) {
    throw tokenlessFailure(what, error.message)
  }
}
/**
 * A GET to github.com that carries no credential, written to `file`: a public repository serves its releases and
 * attestations to anyone. It runs curl, which every hosted runner image has, because curl honours the runner's
 * HTTPS_PROXY and NO_PROXY, as Node's fetch doesn't. `--disable` must come first: it stops curl reading a `.curlrc`,
 * which could add credentials of its own. With `missing`, a 404 is `false` rather than a failure.
 */
function tokenlessGet(url, file, {api = false, missing = false} = {}) {
  const headers = api ? ['--header', 'Accept: application/vnd.github+json', '--header', 'X-GitHub-Api-Version: 2022-11-28'] : []
  const status = Number(curl(url, ['--location', '--proto-redir', '=https', ...headers, '--output', file, '--write-out', '%{http_code}']))
  if (status >= 200 && status < 300) return true
  rmSync(file, {force: true})
  if (missing && status === 404) return false
  const limited = api && (status === 403 || status === 429) ? ', perhaps its limit on requests without a token' : ''
  throw new Error(`${url} answered HTTP ${status}${limited}`)
}
/** Runs curl for `url` with no credential, which `tokenlessGet` describes, and returns what `--write-out` wrote. */
function curl(url, args) {
  const common = ['--disable', '--silent', '--show-error', '--proto', '=https', '--retry', String(retries)]
  const limits = ['--connect-timeout', String(connectTimeoutSeconds), '--max-time', String(requestTimeoutSeconds)]
  const result = spawnSync(tool('curl'), [...common, ...limits, '--user-agent', userAgent, ...args, url], {
    cwd: temporary,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  })
  if (result.error) throw new Error(`curl couldn't run (${result.error.message})`)
  if (result.status !== 0) throw new Error(`${url} couldn't be reached (curl exit status ${result.status}: ${result.stderr.trim()})`)
  return result.stdout.trim()
}
/**
 * The tag of `repository`'s latest release, from where its `releases/latest` page redirects (not the REST API), so
 * every download and the verification's `--source-ref` pin that one release.
 */
function tokenlessLatestTag(repository) {
  const page = path.join(process.env.RUNNER_TEMP ?? '.', 'projections-cli', 'latest-release.html')
  const [status, location] = curl(latestReleaseUrl(repository), ['--output', page, '--write-out', '%{http_code} %{redirect_url}']).split(
    ' ',
  )
  rmSync(page, {force: true})
  return latestTagFromRedirect(repository, Number(status), location)
}
/** `tokenlessGet` of a GitHub API URL, parsed as JSON. */
function tokenlessApi(url) {
  const file = path.join(process.env.RUNNER_TEMP ?? '.', 'projections-cli', 'api-response.json')
  tokenlessGet(url, file, {api: true})
  return JSON.parse(readFileSync(file, 'utf8'))
}
/**
 * The ID of the repository the release must come from: githubnext/projections's is pinned, so the default install asks
 * no API; another cli-repository's is looked up by its current name, as the offline verification guide does.
 */
async function repositoryId(repository) {
  if (repository.toLowerCase() === 'githubnext/projections') return projectionsRepositoryId
  console.log(`Looking up ${repository}'s repository ID`)
  const {id} = tokenlessApi(`https://api.${releaseHost}/repos/${repository}`)
  if (!isRepositoryId(id)) throw new Error(`the API gave ${repository} the repository ID ${JSON.stringify(id)}, not a number`)
  return String(id)
}
/** The Action's own version, from its checkout's package.json; `undefined` when it can't be read. */
function actionVersion() {
  const manifest = path.join(process.env.GITHUB_ACTION_PATH ?? '', 'packages/integrations/github-action/package.json')
  if (!process.env.GITHUB_ACTION_PATH || !existsSync(manifest)) return undefined
  return JSON.parse(readFileSync(manifest, 'utf8')).version
}
async function tokenlessReleases(repository) {
  const releases = []
  for (let page = 1; releases.length < releaseListLimit; page++) {
    const listed = tokenlessApi(`https://api.${releaseHost}/repos/${repository}/releases?per_page=${perPage}&page=${page}`)
    releases.push(...listedReleases(listed))
    if (listed.length < perPage) break
  }
  return releases
}

const directory = path.join(temporary, 'projections-cli')
const windows = process.env.RUNNER_OS === 'Windows'
let installed = path.join(directory, 'bin', windows ? 'projections.exe' : 'projections')
const given = (process.env.INPUT_CLI_PATH ?? '').trim()
// A cli-path CLI is left where it is, even when an earlier step put it in this directory.
if (!given) {
  rmSync(directory, {recursive: true, force: true})
  mkdirSync(path.join(directory, 'bin'), {recursive: true})
}

if (given) {
  // An earlier step installed (and, its own way, verified) the CLI. Verifying it here would need the very network access
  // this input avoids, so the Action runs it as it is: the workflow, not the Action, vouches for where it came from.
  if (process.env.INPUT_BUILD_FROM_SOURCE === 'true') throw new Error('Set cli-path or build-from-source, not both')
  installed = path.resolve(given)
  if (!existsSync(installed) || !statSync(installed).isFile()) throw new Error(`cli-path ${given} is not a file`)
  console.log(`Using the CLI at ${installed} (cli-path); the Action neither downloads nor verifies it`)
} else if (process.env.INPUT_BUILD_FROM_SOURCE === 'true') {
  // The action's own checkout is the public workspace. Nothing from the examined repository is built.
  const root = process.env.GITHUB_ACTION_PATH
  if (!root) throw new Error('GITHUB_ACTION_PATH is not set')
  console.log('Building the Projections CLI from the action source (build-from-source: true)')
  run(process.execPath, ['packages/comparators/default/scripts/build.mjs'], {
    cwd: root,
  })
  // The rules interpreter, which enforces structural rules, is embedded too.
  run(process.execPath, ['packages/comparators/rules/scripts/build.mjs'], {
    cwd: root,
  })
  run('cargo', ['build', '--locked', '--release', '-p', 'projections-cli'], {
    cwd: root,
  })
  copyFileSync(path.join(root, 'target', 'release', windows ? 'projections.exe' : 'projections'), installed)
} else {
  const repository = process.env.INPUT_CLI_REPOSITORY || 'githubnext/projections'
  if (!isRepositoryName(repository)) throw new Error(`cli-repository must be owner/name, not ${repository}`)
  const asset = releaseAsset(process.env.RUNNER_OS, process.env.RUNNER_ARCH)
  const withoutToken = tokenlessReason(process.env.GH_TOKEN, process.env.GITHUB_SERVER_URL, process.env.GITHUB_API_URL)
  if (withoutToken) {
    console.log(`Installing from ${releaseHost} without a token: ${withoutToken}`)
    // No child process can pick a token up from the environment either (gh reads an empty one as none).
    for (const name of tokenVariables) process.env[name] = ''
  }
  let tag = releaseTag(process.env.INPUT_VERSION, process.env.ACTION_REF)
  if (isMajorTag(tag)) {
    // @v0 installs v0's newest stable release, never a later major's: the Action's own version when it runs from that
    // tag, which takes no API request; else the newest the releases API lists.
    const major = tag
    const action = {ref: process.env.ACTION_REF, repository: process.env.ACTION_REPOSITORY, version: actionVersion()}
    const checkout = majorFromCheckout(major, action, repository)
    if (checkout.tag) {
      tag = checkout.tag
      console.log(`${major} is ${tag}, the Action's own version`)
    } else {
      console.log(`Listing ${repository}'s releases to resolve ${major}: ${checkout.reason}`)
      const releases = withoutToken
        ? await tokenless(`list ${repository}'s releases`, () => tokenlessReleases(repository))
        : JSON.parse(
            ghWithToken(
              ['release', 'list', '--repo', repository, '--limit', String(releaseListLimit), '--json', 'tagName,isDraft,isPrerelease'],
              {stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8'},
            ).stdout,
          )
      tag = newestInMajor(releases, major)
      console.log(`${major} is ${tag}`)
    }
  }
  if (withoutToken && !tag) {
    // latest (or an Action pinned to a commit or branch): one concrete release, so an older one can't be passed off as it.
    tag = await tokenless(`find ${repository}'s latest release`, () => tokenlessLatestTag(repository))
    console.log(`The latest release is ${tag}`)
  }
  console.log(`Downloading ${asset} from ${repository} ${tag ?? 'latest release'}`)
  const file = path.join(directory, asset)
  if (withoutToken) {
    for (const name of [asset, `${asset}.sha256`]) {
      await tokenless(`download ${name}`, () => tokenlessGet(releaseDownloadUrl(repository, tag, name), path.join(directory, name)))
    }
  } else {
    ghWithToken([
      'release',
      'download',
      ...(tag ? [tag] : []),
      '--repo',
      repository,
      '--pattern',
      asset,
      '--pattern',
      `${asset}.sha256`,
      '--dir',
      directory,
      '--clobber',
    ])
  }
  const actual = sha256(readFileSync(file))
  const expected = expectedDigest(readFileSync(`${file}.sha256`, 'utf8'), asset)
  if (actual !== expected) throw new Error(`${asset} has SHA-256 ${actual}, but ${asset}.sha256 lists ${expected}`)
  // Build provenance: the asset was built by this repository's release workflow. Checked with or without a token.
  if (withoutToken) {
    // The release's own attestation bundle, downloaded like the asset, verified locally: with --bundle, gh calls no
    // GitHub API and needs no token, only Sigstore's trust roots, which it fetches from their TUF CDNs. This policy is
    // stricter than the online one with a token, which checks only the repository: it pins the approved job, the tag and
    // the repository's ID, so an older release, or one another workflow in the repository signed, can't pass.
    await tokenless(`verify the build provenance of ${asset}`, async () => {
      let bundle = path.join(directory, bundleAsset(asset))
      if (!tokenlessGet(releaseDownloadUrl(repository, tag, bundleAsset(asset)), bundle, {missing: true})) {
        // Releases up to v0.4.0 predate the attached bundle: the attestations API has their attestations. A later
        // release without one is never looked up there: every one attaches it.
        if (!predatesBundles(tag)) {
          throw new Error(
            `${tag} has no ${bundleAsset(asset)}, which every release after ${lastReleaseWithoutBundle} attaches, so the Action won't look its attestations up elsewhere`,
          )
        }
        console.log(`The release has no ${bundleAsset(asset)}; fetching ${asset}'s attestations from the attestations API`)
        bundle = `${file}.attestations.jsonl`
        const url = `https://api.${releaseHost}/repos/${repository}/attestations/sha256:${actual}?per_page=${perPage}`
        writeFileSync(bundle, attestationBundles(tokenlessApi(url)))
      }
      // gh checks the approved job's workflow and this tag's release. Then every verified certificate must name exactly
      // that job at this tag, which doesn't rely on gh's --signer-workflow (a prefix match up to gh 2.101.0), and the
      // repository's ID, which no renamed or impostor repository has.
      const policy = ['--signer-workflow', releaseSignerWorkflow(repository), '--source-ref', `refs/tags/${tag}`]
      const verified = spawnSync(
        tool('gh'),
        ['attestation', 'verify', file, '--repo', repository, ...policy, '--bundle', bundle, '--format', 'json'],
        {
          cwd: temporary,
          stdio: ['ignore', 'pipe', 'inherit'],
          encoding: 'utf8',
          env: ghEnvironment({host: releaseHost, temporary}),
        },
      )
      if (verified.error) throw verified.error
      if (verified.status !== 0) throw new Error(`gh attestation verify --bundle failed with exit status ${verified.status}`)
      const repositoryIdExpected = await repositoryId(repository)
      const problem = attestationIdentityProblem(JSON.parse(verified.stdout || 'null'), {
        repository,
        tag,
        repositoryId: repositoryIdExpected,
      })
      if (problem) throw new Error(problem)
      console.log(
        `Verified ${asset}'s attestation: signed by ${releaseSignerIdentity(repository, tag)} in repository ${repository} (ID ${repositoryIdExpected})`,
      )
    })
  } else {
    // With the job's token, online: the attestations API's attestations for the asset's digest, made by any of the
    // repository's workflows. It pins neither the workflow nor the release, so it proves where the asset was built, not
    // which release it is.
    ghWithToken(['attestation', 'verify', file, '--repo', repository])
  }
  copyFileSync(file, installed)
}
if (!given && !windows) chmodSync(installed, 0o755)
const version = spawnSync(installed, ['--version'], {encoding: 'utf8'})
if (version.status !== 0) throw new Error('The installed CLI did not run')
console.log(version.stdout.trim())
output('cli-path', installed)
output('cli-version', version.stdout.trim())
