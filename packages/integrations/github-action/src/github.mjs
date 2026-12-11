// A minimal client for the GitHub REST API, for the Action's scripts: JSON requests that throw with the response's
// status, and bounded downloads that never send the token past a redirect. No dependencies; Node 20 or later.

/** The REST API version every request asks for. */
const apiVersion = '2022-11-28'
/** The most redirects a download follows (artifact downloads redirect once, to blob storage). */
const maxRedirects = 3

/** An error carrying the HTTP status GitHub answered with. */
export class GitHubError extends Error {
  /** @param {string} message @param {number} status */
  constructor(message, status) {
    super(message)
    this.status = status
  }
}

/**
 * A client for one repository's API (`GITHUB_API_URL` and `GITHUB_REPOSITORY`) with `token`. Routes are relative to
 * the repository (`/pulls/1`); a full URL is requested as it is.
 * @param {{api?: string, repository: string, token?: string}} options
 */
export function gitHub({api = 'https://api.github.com', repository, token}) {
  if (!/^[\w.-]+\/[\w.-]+$/u.test(repository ?? '')) throw new Error(`Not a repository: ${repository}`)
  const base = `${api.replace(/\/+$/u, '')}/repos/${repository}`
  const headers = {
    ...(token ? {authorization: `Bearer ${token}`} : {}),
    accept: 'application/vnd.github+json',
    'x-github-api-version': apiVersion,
    'content-type': 'application/json',
  }
  const url = route => (/^https?:/u.test(route) ? route : `${base}${route}`)
  const describe = (init, route) => `${init.method ?? 'GET'} ${new URL(url(route)).pathname}`

  /** The JSON GitHub answers `route` with; undefined for 204 No Content. */
  async function request(route, init = {}) {
    const response = await fetch(url(route), {...init, headers})
    if (!response.ok) throw new GitHubError(`GitHub returned ${response.status} for ${describe(init, route)}`, response.status)
    return response.status === 204 ? undefined : response.json()
  }

  /** Every item of a paginated list, up to `limit` pages of 100; `key` names the array in an object response. */
  async function list(route, {key, limit = 10} = {}) {
    const items = []
    for (let page = 1; page <= limit; page++) {
      const separator = route.includes('?') ? '&' : '?'
      const value = await request(`${route}${separator}per_page=100&page=${page}`)
      const batch = key ? value?.[key] : value
      if (!Array.isArray(batch)) throw new TypeError(`GitHub's answer to ${route} has no list`)
      items.push(...batch)
      if (batch.length < 100) break
    }
    return items
  }

  /**
   * The bytes at `route`, at most `limit` of them. The token goes only to the API: a redirect (to blob storage, say)
   * is followed without it.
   */
  async function download(route, limit) {
    let target = url(route)
    let init = {headers, redirect: /** @type {const} */ ('manual')}
    for (let redirects = 0; ; redirects++) {
      const response = await fetch(target, init)
      if (response.status >= 300 && response.status < 400 && response.headers.get('location') && redirects < maxRedirects) {
        target = new URL(response.headers.get('location'), target).href
        init = {headers: {}, redirect: 'manual'}
        continue
      }
      if (!response.ok) {
        throw new GitHubError(`GitHub returned ${response.status} for a download from ${new URL(url(route)).pathname}`, response.status)
      }
      if (Number(response.headers.get('content-length') ?? 0) > limit) throw new Error(`The download from ${route} exceeds ${limit} bytes`)
      const chunks = []
      let size = 0
      for await (const chunk of response.body) {
        size += chunk.length
        if (size > limit) throw new Error(`The download from ${route} exceeds ${limit} bytes`)
        chunks.push(chunk)
      }
      return Buffer.concat(chunks)
    }
  }

  return {repository, request, list, download}
}
