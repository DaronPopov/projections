// Which CLI release the Action installs, and how it checks the download. No dependencies; Node 20 or later.

/** The release asset for a runner, following GitHub CLI's precompiled extension names. */
export function releaseAsset(runnerOs, runnerArch) {
  const os = {Linux: 'linux', macOS: 'darwin', Windows: 'windows'}[runnerOs]
  const arch = {X64: 'amd64', ARM64: 'arm64'}[runnerArch]
  if (!os || !arch) throw new Error(`Projections publishes no CLI for ${runnerOs} ${runnerArch}. Set build-from-source: true to build it.`)
  return `gh-projections-${os}-${arch}${os === 'windows' ? '.exe' : ''}`
}

const versionTag = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u
const majorTag = /^v\d+$/u

/**
 * The release tag to install: an explicit version, the action's own version tag, or the latest release (`undefined`).
 * A major tag such as `v0` (`uses: githubnext/projections@v0`, or `version: v0`) is returned as it is, for
 * `newestInMajor` to resolve to that major version's newest stable release, never a later major's.
 */
export function releaseTag(version, actionRef) {
  const explicit = (version ?? '').trim()
  if (explicit && explicit !== 'latest') {
    const tag = explicit.startsWith('v') ? explicit : `v${explicit}`
    if (!versionTag.test(tag) && !majorTag.test(tag)) {
      throw new Error(`version must be latest, a major version such as v0 or a release tag such as v0.1.0, not ${explicit}`)
    }
    return tag
  }
  if (!explicit && (versionTag.test(actionRef ?? '') || majorTag.test(actionRef ?? ''))) return actionRef
  return undefined
}

/** Whether `tag` is a major version tag, such as `v0`, that `newestInMajor` resolves. */
export const isMajorTag = tag => majorTag.test(tag ?? '')

/**
 * The newest stable release of the major version `major` (such as `v0`) among `releases`, as `gh release list --json
 * tagName,isDraft,isPrerelease` lists them: `v0.3.1` rather than `v0.10.0-beta.1` or `v1.0.0`.
 */
export function newestInMajor(releases, major) {
  const wanted = Number(major.slice(1))
  const stable = releases
    .filter(release => !release.isDraft && !release.isPrerelease)
    .map(release => ({
      tag: release.tagName,
      parts: /^v(\d+)\.(\d+)\.(\d+)$/u
        .exec(release.tagName ?? '')
        ?.slice(1)
        .map(Number),
    }))
    .filter(release => release.parts?.[0] === wanted)
    .toSorted((a, b) => b.parts[1] - a.parts[1] || b.parts[2] - a.parts[2])
  if (!stable.length) throw new Error(`No stable ${major}.x.y release to install`)
  return stable[0].tag
}

/** Where the CLI's releases and their attestations are published. */
export const releaseHost = 'github.com'

/** A URL's host name, or the text itself when it isn't a URL, which then matches no expected host. */
const hostOf = url => (URL.canParse(url) ? new URL(url).hostname.toLowerCase() : url)

/**
 * Why the install sends no token to github.com, or `undefined` when it sends `token`. A job's token belongs to the
 * GitHub host the job runs on, so a job on another one, such as GitHub Enterprise Cloud with data residency
 * (`*.ghe.com`) or GitHub Enterprise Server, never sends it to github.com: that would hand one host's credential to
 * another. This is decided from where the job runs (`GITHUB_SERVER_URL` and `GITHUB_API_URL`), before any request, not
 * from how github.com answers. Outside Actions, where neither is set, the token is sent as given.
 */
export function tokenlessReason(token, serverUrl, apiUrl) {
  for (const [url, expected] of [
    [serverUrl, releaseHost],
    [apiUrl, `api.${releaseHost}`],
  ]) {
    if (!url) continue
    const host = hostOf(url)
    if (host !== expected) return `the job runs on ${host}, not ${releaseHost}, so its token stays there`
  }
  return token ? undefined : 'no token was given'
}

/**
 * The release a major tag such as `v0` installs, read from the Action's own checkout rather than the releases API: at
 * `uses: githubnext/projections@v0`, the checkout is the commit `v0` points to, the newest stable v0 release's, and
 * its `package.json` carries that release's version (`tools version --tag` holds every shipped manifest to the tag
 * when the release is cut). That holds only for the Action's own releases, so `cliRepository` must be the Action's
 * repository. `{reason}` says why the checkout can't tell, so the releases API resolves it instead: another
 * `cli-repository`, or an explicit `version: v0` on an Action pinned to a branch, a commit or another version.
 */
export function majorFromCheckout(major, action, cliRepository) {
  const {ref, repository, version} = action
  if ((repository ?? '').toLowerCase() !== cliRepository.toLowerCase()) {
    return {reason: `the Action comes from ${repository || 'an unknown repository'}, not ${cliRepository}`}
  }
  if (ref !== major) return {reason: `the Action runs from ${ref || 'an unknown ref'}, not ${major}`}
  const tag = `v${version ?? ''}`
  if (!/^v\d+\.\d+\.\d+$/u.test(tag) || !tag.startsWith(`${major}.`)) {
    return {reason: `the Action's version ${version ?? '(unreadable)'} is not a stable ${major}.x.y release`}
  }
  return {tag}
}

/**
 * The repository ID of githubnext/projections (`gh api repos/githubnext/projections --jq .id`). A bundle attached to a
 * release is checked only against the names in its signing certificate, which a renamed repository, or another one that
 * took its name, would also carry; the certificate's repository ID can't be reused. See
 * https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/verify-attestations-offline
 */
export const projectionsRepositoryId = '1457238537'

/** The workflow whose attestation the release's bundle holds: the approved job (release-approval.yml) signs every asset. */
export const releaseSignerWorkflow = repository => `${repository}/.github/workflows/release-approval.yml`

/**
 * Why `gh attestation verify --format json`'s results don't prove the repository with ID `expected` made the asset, or
 * `undefined` when every verified attestation names it.
 */
export function repositoryIdProblem(results, expected) {
  if (!Array.isArray(results) || !results.length) return 'gh attestation verify reported no verified attestation'
  const ids = results.map(result => String(result?.verificationResult?.signature?.certificate?.sourceRepositoryIdentifier ?? ''))
  const wrong = ids.filter(id => id !== expected)
  if (wrong.length) return `an attestation comes from repository ID ${wrong[0] || '(none)'}, not ${expected}`
  return undefined
}

/** The release asset holding `asset`'s attestation bundle, which the release workflow attaches beside it. */
export const bundleAsset = asset => `${asset}.sigstore.json`

/** The URL of release `tag`'s `file` on github.com, which a public repository serves without a token. */
export function releaseDownloadUrl(repository, tag, file) {
  return `https://${releaseHost}/${repository}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(file)}`
}

/** The page that redirects to a repository's latest release, `…/releases/tag/<tag>`: a page, not the REST API. */
export const latestReleaseUrl = repository => `https://${releaseHost}/${repository}/releases/latest`

/**
 * The tag `latestReleaseUrl` redirects to, given the HTTP `status` and redirect `location` it answered: resolved once, so
 * every download and the verification's `--source-ref` name the same release, and an older one can't stand in for it.
 */
export function latestTagFromRedirect(repository, status, location) {
  if (status < 300 || status >= 400 || !URL.canParse(location ?? '')) {
    throw new Error(`${latestReleaseUrl(repository)} answered HTTP ${status} without redirecting to a release`)
  }
  const target = new URL(location)
  const prefix = `/${repository}/releases/tag/`.toLowerCase()
  const tag = target.pathname.toLowerCase().startsWith(prefix) ? decodeURIComponent(target.pathname.slice(prefix.length)) : ''
  if (target.protocol !== 'https:' || target.hostname.toLowerCase() !== releaseHost || !versionTag.test(tag)) {
    throw new Error(`${latestReleaseUrl(repository)} redirected to ${location}, not to one of ${repository}'s releases`)
  }
  return tag
}

/** Whether `repository` is an `owner/name` the install may build URLs from: never `.` or `..`, which would leave the repository's path. */
export const isRepositoryName = repository => /^[A-Za-z0-9-]+\/[\w.-]+$/u.test(repository) && !/\/\.\.?$/u.test(repository)

/** Whether `id` is a repository ID: digits only, so an absent or odd answer is never compared as one. */
export const isRepositoryId = id => /^\d+$/u.test(String(id ?? ''))

/** The REST API's releases in the shape `gh release list --json tagName,isDraft,isPrerelease` gives `newestInMajor`. */
export const listedReleases = releases =>
  releases.map(release => ({
    tagName: release.tag_name,
    isDraft: release.draft,
    isPrerelease: release.prerelease,
  }))

/** The Sigstore bundles in the attestations API's answer for a digest, one per line, as `gh attestation verify --bundle` reads them. */
export function attestationBundles(response) {
  const bundles = (response?.attestations ?? []).map(attestation => attestation?.bundle).filter(Boolean)
  if (!bundles.length) throw new Error('the attestations API returned no attestation bundle for the asset')
  return `${bundles.map(bundle => JSON.stringify(bundle)).join('\n')}\n`
}

/** The expected digest of `asset` in a `sha256sum`-format checksum file, such as the release's `<asset>.sha256`. */
export function expectedDigest(sums, asset) {
  const matches = sums
    .split(/\r?\n/u)
    .map(line => /^([0-9a-f]{64}) [ *]?(.+)$/u.exec(line.trim()))
    .filter(match => match?.[2] === asset)
  if (matches.length !== 1) throw new Error(`The checksum file must list ${asset} exactly once`)
  return matches[0][1]
}
