import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import assert from 'node:assert/strict'

const directory = fileURLToPath(new URL('.', import.meta.url))
const probe = createServer()
probe.listen(0, '127.0.0.1')
await once(probe, 'listening')
const port = probe.address().port
await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
const server = spawn(process.execPath, [
  'node_modules/vite/bin/vite.js', directory, '--host', '127.0.0.1', '--port', String(port), '--strictPort',
], {stdio: ['ignore', 'pipe', 'pipe']})
let log = ''
server.stdout.on('data', chunk => { log += chunk })
server.stderr.on('data', chunk => { log += chunk })
const origin = `http://127.0.0.1:${port}`
let browser
try {
  let ready = false
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null) throw new Error(`Vite exited: ${log}`)
    try {
      if ((await fetch(origin)).ok) { ready = true; break }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  if (!ready) throw new Error(`Vite did not start: ${log}`)
  browser = await chromium.launch({executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox']})
  const page = await browser.newPage({viewport: {width: 2000, height: 900}, deviceScaleFactor: 2})
  page.on('pageerror', error => console.error(error))
  for (const option of ['A', 'B', 'C']) {
    await page.goto(`${origin}/?option=${option}`, {waitUntil: 'networkidle'})
    const image = page.locator(`[data-image="${option}"]`)
    await image.waitFor()
    const metrics = await page.locator('.sample').evaluateAll(samples => samples.map(sample => {
      const chip = sample.querySelector('[data-identity="removed"] .pk-chip')
      const sign = chip.querySelector('.pk-chip-sign')
      const unchanged = sample.querySelector('.function-row .pk-chip')
      return {
        width: chip.getBoundingClientRect().width,
        opacity: Number(getComputedStyle(sign).opacity),
        unchangedSign: Boolean(unchanged.querySelector('.pk-chip-sign')),
      }
    }))
    assert.equal(metrics.length, 5)
    assert(metrics.every(metric => !metric.unchangedSign))
    if (option === 'B') {
      assert(metrics[2].width > metrics[0].width + 4)
    } else {
      assert(Math.max(...metrics.map(metric => metric.width)) - Math.min(...metrics.map(metric => metric.width)) < 0.1)
    }
    assert(option === 'C' ? metrics[0].opacity === 1 && metrics[4].opacity === 1 : metrics[0].opacity < 0.01 && metrics[4].opacity < 0.01)
    assert(metrics[2].opacity > 0.99)
    await image.screenshot({path: `${directory}/option-${option.toLowerCase()}.png`})
    console.log(`${option}: widths ${metrics.map(metric => metric.width.toFixed(1)).join(', ')}; endpoint sign opacity ${metrics[0].opacity}, ${metrics[4].opacity}`)
  }
  await page.goto(origin, {waitUntil: 'networkidle'})
  await page.locator('[data-image="comparison"]').screenshot({path: `${directory}/comparison.png`})
} finally {
  if (browser) await browser.close()
  server.kill('SIGTERM')
  if (server.exitCode === null) await once(server, 'exit')
}
