// An in-memory stand-in for the parts of GitHub's REST API the pull request comparison uses: workflow runs and their
// artifacts (served as ZIP archives through a redirect, as GitHub serves them), commits, pull requests, issue comments
// and the Git database the images are committed through. For the tests only.
import {createServer} from 'node:http'
import {createHash} from 'node:crypto'
import {readFileSync, readdirSync, statSync} from 'node:fs'
import path from 'node:path'
import {crc32, deflateRawSync} from 'node:zlib'

/** A ZIP archive of `files` (`[[name, bytes], …]`): stored, or deflated when `deflate` says so. */
export function zip(files, {deflate = false} = {}) {
  const locals = []
  const entries = []
  let offset = 0
  for (const [name, bytes] of files) {
    const data = deflate ? deflateRawSync(bytes) : bytes
    const nameBytes = Buffer.from(name)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(deflate ? 8 : 0, 8)
    header.writeUInt32LE(crc32(bytes), 14)
    header.writeUInt32LE(data.length, 18)
    header.writeUInt32LE(bytes.length, 22)
    header.writeUInt16LE(nameBytes.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 4)
    entry.writeUInt16LE(20, 6)
    entry.writeUInt16LE(deflate ? 8 : 0, 10)
    entry.writeUInt32LE(crc32(bytes), 16)
    entry.writeUInt32LE(data.length, 20)
    entry.writeUInt32LE(bytes.length, 24)
    entry.writeUInt16LE(nameBytes.length, 28)
    entry.writeUInt32LE(offset, 42)
    locals.push(header, nameBytes, data)
    entries.push(entry, nameBytes)
    offset += header.length + nameBytes.length + data.length
  }
  const directory = Buffer.concat(entries)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

/** Every file under `directory`, as `[[relative name, bytes], …]`. */
export function filesOf(directory, prefix = '') {
  return readdirSync(path.join(directory, prefix)).flatMap(name => {
    const relative = prefix ? `${prefix}/${name}` : name
    return statSync(path.join(directory, relative)).isDirectory()
      ? filesOf(directory, relative)
      : [[relative, readFileSync(path.join(directory, relative))]]
  })
}

const gitBlobSha = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')

/**
 * The fake API for `repository`. `state` holds what it serves, and tests change it between runs: `runs` (workflow
 * runs, each with its `artifacts`: `{id, name, directory}`), `commits` (sha → parents), `pulls` (number → pull
 * request), `comments` (issue comments), and the Git database's `refs`.
 */
export async function fakeGitHub(repository) {
  const state = {runs: [], commits: new Map(), pulls: new Map(), comments: [], refs: new Map(), requests: [], fail: new Map()}
  const trees = new Map([['tree-0', new Map()]])
  const gitCommits = new Map()
  let next = 1
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined
    const url = new URL(request.url, 'http://localhost')
    state.requests.push({method: request.method, path: url.pathname, authorization: request.headers.authorization, body})
    const reply = (status, value) => {
      response.writeHead(status, {'content-type': 'application/json'})
      response.end(status === 204 ? undefined : JSON.stringify(value ?? {}))
    }
    let match
    if ((match = /^\/blobs\/(\d+)$/u.exec(url.pathname))) {
      const artifact = state.runs.flatMap(run => run.artifacts ?? []).find(value => value.id === Number(match[1]))
      response.writeHead(200, {'content-type': 'application/zip'})
      return response.end(zip(filesOf(artifact.directory), {deflate: true}))
    }
    const prefix = `/repos/${repository}`
    if (!url.pathname.startsWith(prefix)) return reply(404)
    const route = url.pathname.slice(prefix.length)
    const failure = [...state.fail].find(([pattern]) => pattern.test(`${request.method} ${route}`))
    if (failure) return reply(failure[1])
    if (request.method === 'GET' && (match = /^\/actions\/runs\/(\d+)\/artifacts$/u.exec(route))) {
      const run = state.runs.find(value => value.id === Number(match[1]))
      const artifacts = (run?.artifacts ?? [])
        .filter(artifact => artifact.name === url.searchParams.get('name'))
        .map(({id, name}) => ({id, name, expired: false, size_in_bytes: 1000}))
      return reply(200, {total_count: artifacts.length, artifacts})
    }
    if (request.method === 'GET' && (match = /^\/actions\/artifacts\/(\d+)\/zip$/u.exec(route))) {
      response.writeHead(302, {location: `http://127.0.0.1:${server.address().port}/blobs/${match[1]}`})
      return response.end()
    }
    if (request.method === 'GET' && route === '/actions/runs') {
      const runs = state.runs
        .filter(run => run.head_sha === url.searchParams.get('head_sha') && run.event === url.searchParams.get('event'))
        .map(({artifacts, ...run}) => run)
      return reply(200, {total_count: runs.length, workflow_runs: runs})
    }
    if (request.method === 'GET' && (match = /^\/commits\/(\w+)$/u.exec(route))) {
      const parents = state.commits.get(match[1])
      return parents ? reply(200, {sha: match[1], parents: parents.map(sha => ({sha}))}) : reply(404)
    }
    if (request.method === 'GET' && (match = /^\/pulls\/(\d+)$/u.exec(route))) {
      const pull = state.pulls.get(Number(match[1]))
      return pull ? reply(200, pull) : reply(404)
    }
    if ((match = /^\/issues\/(\d+)\/comments$/u.exec(route))) {
      if (request.method === 'GET') {
        return reply(
          200,
          state.comments.filter(comment => comment.issue === Number(match[1])),
        )
      }
      const comment = {id: next++, issue: Number(match[1]), user: {type: 'Bot'}, body: body.body}
      state.comments.push(comment)
      return reply(201, comment)
    }
    if ((match = /^\/issues\/comments\/(\d+)$/u.exec(route))) {
      const comment = state.comments.find(value => value.id === Number(match[1]))
      if (!comment) return reply(404)
      if (request.method === 'DELETE') {
        state.comments.splice(state.comments.indexOf(comment), 1)
        return reply(204)
      }
      comment.body = body.body
      return reply(200, comment)
    }
    if (request.method === 'GET' && (match = /^\/git\/ref\/heads\/(.+)$/u.exec(route))) {
      const sha = state.refs.get(decodeURIComponent(match[1]))
      return sha ? reply(200, {object: {sha}}) : reply(404)
    }
    if (request.method === 'GET' && (match = /^\/contents\/(.+)$/u.exec(route))) {
      const blob = trees.get(gitCommits.get(url.searchParams.get('ref'))?.tree)?.get(match[1].split('/').map(decodeURIComponent).join('/'))
      return blob ? reply(200, {sha: blob}) : reply(404)
    }
    if (request.method === 'GET' && (match = /^\/git\/commits\/(.+)$/u.exec(route))) {
      return reply(200, {tree: {sha: gitCommits.get(match[1]).tree}})
    }
    if (request.method === 'POST' && route === '/git/blobs') return reply(201, {sha: gitBlobSha(Buffer.from(body.content, 'base64'))})
    if (request.method === 'POST' && route === '/git/trees') {
      const tree = new Map(body.base_tree ? trees.get(body.base_tree) : [])
      for (const entry of body.tree) tree.set(entry.path, entry.sha)
      const sha = `tree-${next++}`
      trees.set(sha, tree)
      return reply(201, {sha})
    }
    if (request.method === 'POST' && route === '/git/commits') {
      const sha = String(next++).padStart(40, '0')
      gitCommits.set(sha, {tree: body.tree, parents: body.parents})
      return reply(201, {sha})
    }
    if (request.method === 'PATCH' && (match = /^\/git\/refs\/heads\/(.+)$/u.exec(route))) {
      state.refs.set(decodeURIComponent(match[1]), body.sha)
      return reply(200, {})
    }
    if (request.method === 'POST' && route === '/git/refs') {
      state.refs.set(body.ref.replace(/^refs\/heads\//u, ''), body.sha)
      return reply(201, {})
    }
    reply(404)
  })
  await new Promise(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })
  /** The files committed at a commit. */
  const committed = commit => [...(trees.get(gitCommits.get(commit)?.tree)?.keys() ?? [])].toSorted()
  return {url: `http://127.0.0.1:${server.address().port}`, state, committed, close: () => server.close()}
}
