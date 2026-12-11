// How the install runs gh and curl: from PATH, never from the checkout, and gh with an environment of its own. No
// dependencies; Node 20 or later.
import {accessSync, constants, mkdtempSync, realpathSync, rmSync, statSync} from 'node:fs'
import path from 'node:path'

/** The extensions a Windows executable the install runs may have: Node runs a `.bat` or `.cmd` only through a shell. */
export const windowsExecutableExtensions = ['.exe', '.com']

/**
 * Where a command named `name` (such as `gh` or `curl`) is, as an absolute path found on `pathVariable` (`PATH`), or
 * `undefined`. Never in the working directory `cwd`: run by its bare name, Windows looks in the current directory before
 * `PATH`, and an empty or relative `PATH` entry means the current directory on Linux and macOS, so a `gh.exe` or `curl`
 * that the checked-out repository planted would run. Only absolute entries other than `cwd` are searched (on Windows, a
 * drive or UNC path, compared without case). `isExecutable(file)` says whether a candidate file can be run, and
 * `canonical(directory)` resolves a directory's symbolic links, so a link to the checkout is the checkout too.
 */
export function executableOnPath(name, {pathVariable, platform, cwd, isExecutable, canonical = directory => directory}) {
  const windows = platform === 'win32'
  const paths = windows ? path.win32 : path.posix
  const absolute = windows ? entry => /^(?:[A-Za-z]:[\\/]|\\\\)/u.test(entry) : paths.isAbsolute
  const key = directory => {
    const resolved = canonical(paths.resolve(directory))
    return windows ? resolved.toLowerCase() : resolved
  }
  const names = windows ? windowsExecutableExtensions.map(extension => `${name}${extension}`) : [name]
  for (const entry of (pathVariable ?? '').split(paths.delimiter)) {
    // Windows allows an entry in quotes.
    const directory = windows ? entry.replace(/^"(.*)"$/u, '$1') : entry
    if (!absolute(directory) || key(directory) === key(cwd)) continue
    const found = names.map(candidate => paths.join(directory, candidate)).find(file => isExecutable(file))
    if (found) return found
  }
  return undefined
}

function isExecutableFile(file) {
  try {
    if (!statSync(file).isFile()) return false
    if (process.platform !== 'win32') accessSync(file, constants.X_OK)
    return true
  } catch {
    return false
  }
}
/** `directory` with its symbolic links resolved, or as it is when it doesn't exist. */
function realDirectory(directory) {
  try {
    return realpathSync.native(directory)
  } catch {
    return directory
  }
}
const found = new Map()
/**
 * The absolute path of `gh` or `curl` on this process's PATH, never one in the checkout it runs in
 * (`executableOnPath`). Run it from `RUNNER_TEMP` too, so nothing it looks up relative to its working directory comes
 * from the checkout.
 */
export function tool(name) {
  if (!found.has(name)) {
    const file = executableOnPath(name, {
      pathVariable: process.env.PATH,
      platform: process.platform,
      cwd: process.cwd(),
      isExecutable: isExecutableFile,
      canonical: realDirectory,
    })
    if (!file) throw new Error(`${name} isn't on PATH (outside the working directory); the install needs it`)
    found.set(name, file)
  }
  return found.get(name)
}

// What gh may read from the job's environment: how to run (PATH and the home, temporary and Windows system directories)
// and how to reach the network (proxies and extra CA certificates). No GH_*, XDG_* or other setting reaches it, so
// neither does any gh configuration the runner or an earlier step left, such as an api_host gateway for github.com.
const ghInheritedVariables = [
  'PATH',
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'SystemRoot',
  'windir',
  'TEMP',
  'TMP',
  'TMPDIR',
  'HTTPS_PROXY',
  'https_proxy',
  'HTTP_PROXY',
  'http_proxy',
  'NO_PROXY',
  'no_proxy',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
]
let ghConfigDirectory
/**
 * gh's whole environment, with `token` when it's given: `ghInheritedVariables`, `GH_HOST=host`, so the token goes to
 * that host whatever GH_HOST the workflow set, and a fresh, private, empty `GH_CONFIG_DIR` in `temporary`, removed when
 * the process exits, so no gh configuration on the runner can send the token elsewhere (an `api_host` in `hosts.yml`
 * sends a host's API requests, with its token, to a gateway) or add a stored credential to a call without a token.
 */
export function ghEnvironment({host, temporary, token}) {
  if (!ghConfigDirectory) {
    ghConfigDirectory = mkdtempSync(path.join(temporary, 'projections-gh-'))
    process.on('exit', () => rmSync(ghConfigDirectory, {recursive: true, force: true}))
  }
  const environment = {}
  for (const name of ghInheritedVariables) {
    // Windows reads variable names without case, so HTTPS_PROXY and https_proxy are one variable there.
    const duplicate = process.platform === 'win32' && Object.keys(environment).some(key => key.toLowerCase() === name.toLowerCase())
    if (process.env[name] !== undefined && !duplicate) environment[name] = process.env[name]
  }
  return {
    ...environment,
    GH_CONFIG_DIR: ghConfigDirectory,
    GH_HOST: host,
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    ...(token ? {GH_TOKEN: token} : {}),
  }
}
