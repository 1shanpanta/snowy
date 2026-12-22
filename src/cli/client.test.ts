import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { lineSplitter } from '../shared/socket'
import { SnowyClient } from './client'

let cliDir: string
let dir: string
let server: net.Server
let opened: number
let live: Set<net.Socket>
/** What the fake app answers to any tool but hello. */
let result: unknown

/** The real `snowy` command, built once for the tests that run it. */
beforeAll(async () => {
  cliDir = mkdtempSync('/tmp/snowy-cli-build-')
  await build({
    configFile: false,
    logLevel: 'silent',
    ssr: { noExternal: true },
    build: { ssr: resolve('src/cli/index.ts'), outDir: cliDir, rollupOptions: { output: { entryFileNames: 'snowy.mjs' } } }
  })
  return () => rmSync(cliDir, { recursive: true, force: true })
}, 60_000)

beforeEach(async () => {
  dir = mkdtempSync('/tmp/snowy-test-')
  process.env['SNOWY_SOCKET'] = join(dir, 'agent.sock')
  mkdirSync(join(dir, 'clients'))
  writeFileSync(join(dir, 'clients', 'bot.key'), 'key\n')
  opened = 0
  live = new Set()
  result = []
  server = net.createServer((conn) => {
    opened += 1
    live.add(conn)
    conn.on('close', () => live.delete(conn))
    conn.on('error', () => undefined)
    conn.on(
      'data',
      lineSplitter((line) => {
        const { id, tool } = JSON.parse(line) as { id: number; tool: string }
        conn.write(JSON.stringify({ id, ok: true, result: tool === 'hello' ? {} : result }) + '\n')
      })
    )
  })
  await new Promise<void>((done) => server.listen(join(dir, 'agent.sock'), done))
})

afterEach(() => {
  for (const conn of live) conn.destroy()
  server.close()
  delete process.env['SNOWY_SOCKET']
  rmSync(dir, { recursive: true, force: true })
})

const tick = (ms = 50) => new Promise((done) => setTimeout(done, ms))

/** Runs `snowy` as an agent does, with its output on a pipe that is read late. */
async function runCli(args: string[], readDelay = 0): Promise<{ code: number | null; out: string }> {
  const child = spawn(process.execPath, [join(cliDir, 'snowy.mjs'), ...args], {
    env: { ...process.env, SNOWY_CLIENT: 'bot' }
  })
  let out = ''
  child.stdout.setEncoding('utf8')
  const ended = new Promise<number | null>((done) => child.on('close', done))
  await tick(readDelay)
  child.stdout.on('data', (chunk) => (out += String(chunk)))
  return { code: await ended, out }
}

it('leaves no connection behind when the client has no key', async () => {
  const client = new SnowyClient('no-key')
  for (let i = 0; i < 3; i++) await expect(client.call('list_tabs', {})).rejects.toThrow(/No key/)
  await tick()
  expect(live.size).toBe(0)
})

it('opens one connection for two first calls at once', async () => {
  const client = new SnowyClient('bot')
  await Promise.all([client.call('list_tabs', {}), client.call('list_profiles', {})])
  expect(opened).toBe(1)
  client.close()
})

it('prints the whole of a long result to a pipe', async () => {
  const text = 'x'.repeat(190 * 1024)
  result = { name: 'notes.txt', text }
  const { out } = await runCli(['read_attachment', 'name=notes.txt'], 1500)
  expect(out.length).toBeGreaterThan(text.length)
}, 30_000)

it('reports a reply over 1 MB as an error of the call', async () => {
  result = { text: 'x'.repeat(1_100_000) }
  const { code, out } = await runCli(['read_page', 'tabId=t'])
  expect(out).toContain('too big')
  expect(code).toBe(1)
}, 30_000)
