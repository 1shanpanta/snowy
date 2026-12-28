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
/** The session id of each hello, in order. */
let sessions: (string | undefined)[]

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
  sessions = []
  server = net.createServer((conn) => {
    opened += 1
    live.add(conn)
    conn.on('close', () => live.delete(conn))
    conn.on('error', () => undefined)
    conn.on(
      'data',
      lineSplitter((line) => {
        const { id, tool, args } = JSON.parse(line) as { id: number; tool: string; args?: { session?: string } }
        if (tool === 'hello') sessions.push(args?.session)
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

/** Empty, so the session of whatever runs the tests does not leak in. */
const cliEnv = (env: Record<string, string> = {}) => ({
  ...process.env,
  SNOWY_CLIENT: 'bot',
  SNOWY_SESSION: '',
  CLAUDE_CODE_SESSION_ID: '',
  CODEX_THREAD_ID: '',
  ...env
})

/** Runs `snowy` as an agent does, with its output on a pipe that is read late. */
async function runCli(
  args: string[],
  readDelay = 0,
  env: Record<string, string> = {}
): Promise<{ code: number | null; out: string }> {
  const child = spawn(process.execPath, [join(cliDir, 'snowy.mjs'), ...args], { env: cliEnv(env) })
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

it('sends the same session id after a redial', async () => {
  const client = new SnowyClient('bot', 's1')
  await client.call('list_tabs', {})
  for (const conn of live) conn.destroy()
  await tick()
  await client.call('list_tabs', {})
  expect(sessions).toEqual(['s1', 's1'])
  client.close()
})

it('makes no second copy of a saved picture', async () => {
  result = { image: 'AAAA', path: '/saved/card.jpg' }
  const { out } = await runCli(['screenshot', 'tabId=t', 'save=card'])
  expect(JSON.parse(out)).toEqual({ path: '/saved/card.jpg' })
}, 30_000)

const AGENTS = { CLAUDE_CODE_SESSION_ID: 'claude-1', CODEX_THREAD_ID: 'codex-1' }

it.each([
  ['the flag first', ['--session', 'flag'], { SNOWY_SESSION: 'env', ...AGENTS }, 'flag'],
  ['SNOWY_SESSION next', [], { SNOWY_SESSION: 'env', ...AGENTS }, 'env'],
  ['the Claude Code id', [], { CLAUDE_CODE_SESSION_ID: 'claude-1' }, 'claude-1'],
  ['the Codex id', [], { CODEX_THREAD_ID: 'codex-1' }, 'codex-1'],
  ['both agent ids', [], AGENTS, 'claude-1.codex-1'],
  ['no id when the variables are empty', [], {}, undefined]
])('takes %s as the session of a shell call', async (_name, flags, env, expected) => {
  await runCli(['list_tabs', ...flags], 0, env)
  expect(sessions).toEqual([expected])
}, 30_000)

it.each([[['--profile', 'work']], [['--profiles']], [['--profiles=']]])(
  'asks for no access when connect gets %j',
  async (flags) => {
    const { code } = await runCli(['connect', 'bot', ...flags])
    expect(code).toBe(2)
    expect(opened).toBe(0)
  },
  30_000
)

it.each([[['connect', 'my', 'agent']], [['revoke', 'a', 'b']], [['click', '5']]])(
  'sends nothing and exits with 2 for %j',
  async (words) => {
    const { code } = await runCli(words)
    expect([code, opened]).toEqual([2, 0])
  },
  30_000
)

it('lists the keys of each tool, and marks those it can leave out', async () => {
  const { out } = await runCli(['tools'])
  expect(out.split('\n').find((line) => line.startsWith('type '))).toMatch(/\(tabId, ref, text, submit\?.*\)$/)
}, 30_000)

it('takes a flag written with an equals sign', async () => {
  await runCli(['list_tabs', '--session=joined'])
  expect(sessions).toEqual(['joined'])
}, 30_000)

it.each([[['--session']], [['--session', '--client', 'bot']], [['--session', '']]])(
  'refuses %j with no session id',
  async (flags) => {
    const { code } = await runCli(['list_tabs', ...flags])
    expect(code).toBe(2)
    expect(sessions).toEqual([])
  },
  30_000
)

/** Starts `snowy mcp`, makes one tool call and ends it. */
async function mcpCall(args: string[] = []): Promise<void> {
  const child = spawn(process.execPath, [join(cliDir, 'snowy.mjs'), 'mcp', ...args], {
    env: cliEnv({ CLAUDE_CODE_SESSION_ID: 'claude-1' })
  })
  const send = (message: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  const answered = new Promise<void>((done) =>
    child.stdout.on(
      'data',
      lineSplitter((line) => {
        if ((JSON.parse(line) as { id?: number }).id === 2) done()
      })
    )
  )
  const clientInfo = { name: 'test', version: '1' }
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo } })
  send({ method: 'notifications/initialized' })
  send({ id: 2, method: 'tools/call', params: { name: 'list_tabs', arguments: {} } })
  await answered
  child.stdin.end()
  await new Promise((done) => child.on('close', done))
}

it('gives each MCP process its own session, unless one is named', async () => {
  await mcpCall()
  await mcpCall()
  await mcpCall(['--session', 'named'])
  const [first, second, named] = sessions
  expect(first).toMatch(/^[0-9a-f-]{36}$/)
  expect(second).toMatch(/^[0-9a-f-]{36}$/)
  expect(second).not.toBe(first)
  expect(named).toBe('named')
}, 30_000)
