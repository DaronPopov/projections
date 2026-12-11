// Commits files to a branch through GitHub's Git database API, never forced: the snapshots the Action publishes, and
// the pull request comparison's images. Nothing here runs repository code, and no Git credentials are written to disk.
import {gitBlobSha} from './lib.mjs'

const encode = value => value.split('/').map(encodeURIComponent).join('/')

/**
 * Commits `files` (`{path, bytes}`, repository paths) to `branch` with `client` (see github.mjs), skipping the commit
 * when every file is already there. With `expected`, nothing is committed unless the branch is still at that commit
 * (`{moved: true}`); with `orphan`, a missing branch is created without history. Returns the branch's commit holding
 * the files and how many changed.
 * @param {{request: (route: string, init?: any) => Promise<any>}} client
 * @param {{branch: string, files: {path: string, bytes: Buffer}[], message: string, orphan?: boolean, expected?: string}} options
 * @returns {Promise<{commit?: string, changed: number, moved?: boolean}>}
 */
export async function commitFiles(client, {branch, files, message, orphan = false, expected}) {
  const {request} = client
  /** The branch's head commit, or undefined when it doesn't exist. */
  async function head() {
    try {
      return (await request(`/git/ref/heads/${encode(branch)}`)).object.sha
    } catch (error) {
      if (error.status === 404) return undefined
      throw error
    }
  }
  /** The blob ID of a committed file, or undefined. */
  async function committed(file, commit) {
    try {
      const value = await request(`/contents/${encode(file)}?ref=${commit}`)
      return Array.isArray(value) ? undefined : value.sha
    } catch (error) {
      if (error.status === 404) return undefined
      throw error
    }
  }

  const parent = await head()
  if (expected && parent !== expected) return {moved: true, changed: 0}
  if (!parent && !orphan) throw new Error(`Branch ${branch} does not exist`)
  const changed = []
  for (const file of files) {
    if (!parent || (await committed(file.path, parent)) !== gitBlobSha(file.bytes)) changed.push(file)
  }
  if (!changed.length) return {commit: parent, changed: 0}
  const tree = parent ? (await request(`/git/commits/${parent}`)).tree.sha : undefined
  const entries = []
  for (const file of changed) {
    const blob = await request('/git/blobs', {
      method: 'POST',
      body: JSON.stringify({content: file.bytes.toString('base64'), encoding: 'base64'}),
    })
    entries.push({path: file.path, mode: '100644', type: 'blob', sha: blob.sha})
  }
  const created = await request('/git/trees', {method: 'POST', body: JSON.stringify({...(tree ? {base_tree: tree} : {}), tree: entries})})
  const commit = await request('/git/commits', {
    method: 'POST',
    body: JSON.stringify({message, tree: created.sha, parents: parent ? [parent] : []}),
  })
  if (parent) {
    // Never forced: a concurrent push wins, and this run's files are dropped.
    await request(`/git/refs/heads/${encode(branch)}`, {method: 'PATCH', body: JSON.stringify({sha: commit.sha, force: false})})
  } else {
    await request('/git/refs', {method: 'POST', body: JSON.stringify({ref: `refs/heads/${branch}`, sha: commit.sha})})
  }
  return {commit: commit.sha, changed: changed.length}
}

/** A raw URL of a committed file, pinned to the commit so a later comment never shows another run's file. */
export function rawUrl(server, repository, commit, file) {
  return `${server}/${repository}/raw/${commit}/${encode(file)}`
}
