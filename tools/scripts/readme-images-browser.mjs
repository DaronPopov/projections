#!/usr/bin/env node
// The browser readme-images.mjs gives the CLI (`--browser`), so the images draw in the same pinned fonts on every
// machine. It starts the real browser (README_IMAGES_BROWSER) with the CLI's arguments and relays the DevTools pipe
// between them (`--remote-debugging-pipe`: NUL-delimited JSON, the CLI's commands on descriptor 3 and the browser's
// replies on 4). Every HTML document the CLI serves the page (the page itself and each renderer frame) passes through
// `Fetch.fulfillRequest`; there it gains README_IMAGES_FONTS, a stylesheet of `data:` @font-face rules that points the
// theme's font variables at them, and a page policy without a font source of its own allows `data:` fonts. Nothing
// else changes. Unix only, like the pipe.
import {spawn} from 'node:child_process'
import {createReadStream, createWriteStream, readFileSync} from 'node:fs'

const browser = process.env.README_IMAGES_BROWSER
const fonts = process.env.README_IMAGES_FONTS
if (!browser || !fonts) {
  console.error('readme-images-browser.mjs runs from readme-images.mjs, with README_IMAGES_BROWSER and README_IMAGES_FONTS set')
  process.exit(2)
}
const style = `<style data-readme-images-fonts>${readFileSync(fonts, 'utf8')}</style>`

const child = spawn(browser, process.argv.slice(2), {
  stdio: ['inherit', 'inherit', 'inherit', 'pipe', 'pipe'],
})
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => child.kill(signal))
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))

/** Calls `each` with every NUL-terminated message read from `from`, and `end` once it closes. */
function messages(from, each, close) {
  let pending = Buffer.alloc(0)
  from.on('end', close)
  from.on('data', chunk => {
    pending = Buffer.concat([pending, chunk])
    let end
    while ((end = pending.indexOf(0)) !== -1) {
      each(pending.subarray(0, end))
      pending = pending.subarray(end + 1)
    }
  })
}

/** `message` with the fonts added if it answers a request with an HTML document. */
function withFonts(message) {
  if (!message.includes('"Fetch.fulfillRequest"')) return message
  const command = JSON.parse(message.toString('utf8'))
  const params = command.params ?? {}
  const headers = params.responseHeaders ?? []
  const header = name => headers.find(entry => entry.name.toLowerCase() === name)
  if (command.method !== 'Fetch.fulfillRequest' || !/^text\/html\b/iu.test(header('content-type')?.value ?? '')) return message
  const html = Buffer.from(params.body ?? '', 'base64').toString('utf8')
  const head = /<head\b[^>]*>/iu.exec(html)
  const at = head ? head.index + head[0].length : 0
  params.body = Buffer.from(html.slice(0, at) + style + html.slice(at), 'utf8').toString('base64')
  const policy = header('content-security-policy')
  if (policy && !/(?:^|;)\s*font-src\b/iu.test(policy.value)) policy.value += "; font-src 'self' data:"
  return Buffer.from(JSON.stringify(command), 'utf8')
}

const toBrowser = child.stdio[3]
const toCli = createWriteStream(null, {fd: 4})
// Either side may close first as the CLI stops the browser.
for (const stream of [toBrowser, toCli]) stream.on('error', () => undefined)
messages(
  createReadStream(null, {fd: 3}),
  message => toBrowser.write(Buffer.concat([withFonts(message), Buffer.of(0)])),
  () => toBrowser.end(),
)
messages(
  child.stdio[4],
  message => toCli.write(Buffer.concat([message, Buffer.of(0)])),
  () => toCli.end(),
)
