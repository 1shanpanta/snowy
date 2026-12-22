#!/usr/bin/env node
/**
 * Performance budget check. It starts the built app in the background, measures it, and
 * fails when the median of RUNS runs is over a budget in scripts/perf-budgets.json.
 *
 * Usage:
 *   pnpm build && pnpm perf                 check the built app in out/
 *   pnpm perf --app /path/to/snowy.app      check a packaged app instead
 *
 * It measures: launch to a drawn window, and the time of new_tab, read_page, get_page_text
 * and screenshot on a page it serves itself. The app runs in a temp data folder and never
 * takes focus: the script fails if snowy becomes the frontmost app. It builds nothing.
 * Exit code: 0 within budget, 1 over budget, 2 could not run, 3 snowy took focus.
 * Needs Node 22 or newer (global WebSocket) and macOS.
 */
import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { checkBudgets, formatTable } from './perf-lib.mjs'

const RUNS = 5
const CLIENT = 'perf'
const SENTINEL = 'perf-test-sentinel'
const run = promisify(execFile)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const cli = join(root, 'out', 'main', 'snowy.js')

/** A fixed page with headings, links, buttons and text, so every run reads the same thing. */
function testPage() {
  const sections = Array.from(
    { length: 60 },
    (_, i) => `<section><h2>Section ${i}</h2><p>${SENTINEL} ${'lorem ipsum dolor sit amet '.repeat(12)}</p>
<a href="#s${i}">Link ${i}</a> <button type="button">Button ${i}</button></section>`
  ).join('\n')
  return `<!doctype html><meta charset="utf-8"><title>Perf test</title>
<style>body{font:16px sans-serif;margin:2rem;max-width:60rem}section{margin:1rem 0}</style>
<h1>Perf test heading</h1><input aria-label="Search" value="">
${sections}
<script>addEventListener('load', () => fetch('/loaded'))</script>`
}

/** Serves the test page. `expectLoad()` resolves when the next page load reports back. */
async function startPageServer() {
  let onLoaded = null
  const server = createServer((req, res) => {
    if (req.url === '/loaded') {
      res.writeHead(204).end()
      onLoaded?.()
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(testPage())
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    expectLoad: () => new Promise((done) => (onLoaded = done)),
    close: () => new Promise((done) => server.close(done))
  }
}

async function waitFor(label, check, timeoutMs = 30_000) {
  const end = performance.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (performance.now() > end) throw new Error(`Timed out waiting for ${label}`)
    await sleep(20)
  }
}

function withTimeout(promise, label, timeoutMs = 30_000) {
  return Promise.race([promise, sleep(timeoutMs).then(() => Promise.reject(new Error(`Timed out waiting for ${label}`)))])
}

/** A small Chrome DevTools Protocol client over the global WebSocket. */
async function cdp(url) {
  const ws = new WebSocket(url)
  await new Promise((done, fail) => {
    ws.onopen = done
    ws.onerror = () => fail(new Error(`Cannot open ${url}`))
  })
  let nextId = 0
  const pending = new Map()
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    const call = pending.get(message.id)
    if (!call) return
    pending.delete(message.id)
    if (message.error) call.fail(new Error(message.error.message))
    else call.done(message.result)
  }
  // A closed page sends no reply, so a call on it would wait forever.
  ws.onclose = () => {
    for (const call of pending.values()) call.fail(new Error('The page closed'))
    pending.clear()
  }
  return {
    send: (method, params = {}) =>
      new Promise((done, fail) => {
        // A closed socket drops a message with no error.
        if (ws.readyState !== WebSocket.OPEN) return fail(new Error('The page closed'))
        const id = ++nextId
        pending.set(id, { done, fail })
        ws.send(JSON.stringify({ id, method, params }))
      }),
    close: () => ws.close()
  }
}

/** Connects to a page once the list shows it. A page is listed a moment before it accepts a socket. */
function attach(label, findTarget) {
  return waitFor(label, async () => {
    const target = await findTarget()
    return target && (await cdp(target.webSocketDebuggerUrl).catch(() => null))
  })
}

async function evaluate(page, expression) {
  const { result } = await page.send('Runtime.evaluate', { expression, returnByValue: true })
  return result.value
}

async function frontmostApp() {
  const { stdout } = await run('osascript', [
    '-e', 'tell application "System Events"',
    '-e', 'set p to first process whose frontmost is true',
    '-e', 'return ((unix id of p) as text) & " " & (name of p)',
    '-e', 'end tell'
  ])
  const [pid, ...name] = stdout.trim().split(' ')
  return { pid: Number(pid), name: name.join(' ') }
}

/** pgrep exits 1 when nothing matches, which is the answer and not an error. */
async function pidsOf(dataDir) {
  try {
    const { stdout } = await run('pgrep', ['-f', `user-data-dir=${dataDir}`])
    return stdout.split('\n').filter(Boolean).map(Number)
  } catch (error) {
    if (error.code === 1) return []
    throw error
  }
}

function electronApp() {
  const executable = createRequire(import.meta.url)('electron')
  return executable.slice(0, executable.indexOf('.app') + 4)
}

function parseArgs(argv) {
  const at = argv.indexOf('--app')
  return at >= 0 ? { app: argv[at + 1] } : { app: null }
}

class FocusError extends Error {}

async function main() {
  const { app: packagedApp } = parseArgs(process.argv.slice(2))
  if (!existsSync(cli)) throw new Error('out/main/snowy.js is missing. Run pnpm build first.')
  if (packagedApp && !existsSync(packagedApp)) throw new Error(`No app at ${packagedApp}`)
  const budgets = JSON.parse(readFileSync(join(root, 'scripts', 'perf-budgets.json'), 'utf8'))
  const frontBefore = await frontmostApp()

  const dataDir = mkdtempSync(join(tmpdir(), 'snowy-perf-'))
  const socket = join(dataDir, 'agent.sock')
  if (socket.length > 100) throw new Error(`Socket path is too long: ${socket}`)
  const env = { ...process.env, SNOWY_SOCKET: socket }
  const page = await startPageServer()
  const shotDirs = []

  /** Ends our instance, and only ours: every process of it has the unique data folder on its command line. */
  async function quit() {
    for (const pid of await pidsOf(dataDir)) process.kill(pid)
    await waitFor('the app to exit', async () => (await pidsOf(dataDir)).length === 0, 10_000)
  }

  async function cleanup() {
    await quit().catch(() => undefined)
    await page.close()
    for (const dir of shotDirs) rmSync(dir, { recursive: true, force: true })
    rmSync(dataDir, { recursive: true, force: true })
  }
  process.once('SIGINT', () => void cleanup().finally(() => process.exit(130)))

  async function launch() {
    rmSync(join(dataDir, 'DevToolsActivePort'), { force: true })
    const appArgs = packagedApp ? [] : [root]
    const started = performance.now()
    await run('open', [
      '-g', '-n',
      '--stdout', join(dataDir, 'out.log'),
      '--stderr', join(dataDir, 'err.log'),
      '--env', `SNOWY_SOCKET=${socket}`,
      '-a', packagedApp ?? electronApp(),
      '--args', ...appArgs,
      '--remote-debugging-port=0', `--user-data-dir=${dataDir}`, '--background'
    ])
    // Port 0 lets the system pick a free port. Chromium writes it to this file.
    const active = await waitFor('DevToolsActivePort', () => {
      try {
        return readFileSync(join(dataDir, 'DevToolsActivePort'), 'utf8').trim().split('\n')
      } catch {
        return null
      }
    })
    const base = `127.0.0.1:${active[0]}`
    const pages = () => fetch(`http://${base}/json/list`).then((res) => res.json())
    const windowPage = await attach('the window page', async () => (await pages()).find((p) => p.title === 'snowy'))
    await waitFor('the window to draw', () =>
      evaluate(
        windowPage,
        `document.readyState === 'complete' && (document.getElementById('root')?.childElementCount ?? 0) > 0`
      )
    )
    windowPage.close()
    return { ms: performance.now() - started, pages }
  }

  /** Answers the approval card through its own page, so nobody has to click. */
  async function connectAgent(pages) {
    let connected = false
    const connecting = run(process.execPath, [cli, 'connect', CLIENT], { env }).finally(() => (connected = true))
    // A failure can come while the card is still awaited. The await at the end reports it.
    connecting.catch(() => undefined)
    // The card closes the moment it is answered, so a failed call on it can mean it is already done.
    await waitFor('the approval card', async () => {
      if (connected) return true
      const target = (await pages()).find((p) => p.url.includes('prompt.html'))
      const card = target && (await cdp(target.webSocketDebuggerUrl).catch(() => null))
      if (!card) return false
      const clicked = await evaluate(
        card,
        `(() => {
          const allow = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Allow')
          allow?.click()
          return Boolean(allow)
        })()`
      ).catch(() => false)
      card.close()
      return clicked
    })
    await connecting
  }

  async function snowy(tool, ...words) {
    const started = performance.now()
    const { stdout } = await run(process.execPath, [cli, tool, ...words, '--client', CLIENT], { env })
    return { ms: performance.now() - started, json: JSON.parse(stdout) }
  }

  const expectIn = (json, text, tool) => {
    if (!JSON.stringify(json).includes(text)) throw new Error(`${tool} did not return the test page`)
  }

  const samples = { start: [], new_tab: [], read_page: [], get_page_text: [], screenshot: [] }

  /**
   * Fails when our app is in front, because that is stealing focus. Another app in front
   * means the user switched apps, so it only warns: a false alarm would teach people to ignore it.
   */
  async function assertFocusKept() {
    const front = await frontmostApp()
    if ((await pidsOf(dataDir)).includes(front.pid)) {
      throw new FocusError(`snowy took focus from "${frontBefore.name}". An agent action must never do that.`)
    }
    if (front.name !== frontBefore.name) {
      console.warn(`Note: the frontmost app is now "${front.name}", not "${frontBefore.name}". Not snowy, so the check goes on.`)
    }
  }
  let granted = false
  try {
    for (let n = 1; n <= RUNS; n++) {
      const { ms: startMs, pages } = await launch()
      await assertFocusKept()
      if (!granted) {
        await connectAgent(pages)
        granted = true
      }
      const [profile] = (await snowy('list_profiles')).json
      const loaded = page.expectLoad()
      const opened = await snowy('new_tab', `profile=${profile.id}`, `url=${page.url}`)
      await withTimeout(loaded, 'the test page to load')
      const tabId = `tabId=${opened.json.tabId}`
      const read = await snowy('read_page', tabId)
      expectIn(read.json, 'Perf test heading', 'read_page')
      const text = await snowy('get_page_text', tabId)
      expectIn(text.json, SENTINEL, 'get_page_text')
      const shot = await snowy('screenshot', tabId)
      shotDirs.push(dirname(shot.json.file))
      if (statSync(shot.json.file).size === 0) throw new Error('screenshot wrote an empty file')
      await snowy('close_tab', tabId)

      samples.start.push(startMs)
      samples.new_tab.push(opened.ms)
      samples.read_page.push(read.ms)
      samples.get_page_text.push(text.ms)
      samples.screenshot.push(shot.ms)
      console.log(
        `run ${n}/${RUNS}: ` + Object.entries(samples).map(([name, list]) => `${name} ${Math.round(list.at(-1))} ms`).join(', ')
      )
      await assertFocusKept()
      await quit()
    }
  } finally {
    await cleanup()
  }

  const rows = checkBudgets(samples, budgets)
  console.log(`\n${formatTable(rows)}`)
  const over = rows.filter((row) => !row.ok)
  if (over.length) console.error(`\nOver budget: ${over.map((row) => row.name).join(', ')}`)
  return over.length ? 1 : 0
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error.message)
    process.exit(error instanceof FocusError ? 3 : 2)
  }
)
