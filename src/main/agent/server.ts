import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, rmSync } from 'node:fs'
import net from 'node:net'
import { dirname } from 'node:path'
import { z } from 'zod'
import { isTool, TOOLS, type WireRequest, type WireResponse } from '../../shared/tools'
import { lineSplitter } from '../../shared/socket'
import { WRITE_WINDOW_MS, WriteGate } from './gate'
import { CLIENT_NAME, type GrantStore } from './grants'
import { AgentSession, ResultLog } from './session'
import { callTool, ToolError, type Host, type RequireWrite } from './tools'

const GRANT_TTL_MS = 12 * 3_600_000

/** The sites the agent's tabs are on, so the card shows where a write window would reach. */
function tabSites(tabs: { url: string }[]): string[] {
  const hosts = tabs.map((tab) => {
    try {
      return new URL(tab.url).hostname
    } catch {
      return ''
    }
  })
  return [...new Set(hosts.filter(Boolean))]
}
const CONNECT_COOLDOWN_MS = 10_000

export type ServerDeps = {
  host: Host
  grants: GrantStore
  saveGrants(): void
  /** Asks the user. Resolves true only on an explicit Allow. */
  confirmConnect(
    client: string,
    profileNames: string[],
    hours: number,
    from: ConnectOrigin,
    gone: AbortSignal
  ): Promise<boolean>
  /** Asks the user to let one client click and type for a while. Resolves true only on an explicit hold. */
  confirmWrite(request: WriteRequest, gone: AbortSignal): Promise<boolean>
}

export type WriteRequest = { client: string; what: string; sites: string[]; minutes: number }

/** What the program says about itself. snowy cannot check it, so the box labels it as a claim. */
export type ConnectOrigin = { cwd: string; parent: string }

type ClientState = { scope: Set<string>; results: ResultLog; gate: WriteGate }

const requestShape = z.object({ id: z.number().int(), tool: z.string(), args: z.unknown().optional() })
const connectShape = z.object({
  client: z.string(),
  profiles: z.array(z.string()).optional(),
  from: z.object({ cwd: z.string().max(300), parent: z.string().max(100) }).optional()
})
const helloShape = z.object({ client: z.string(), key: z.string() })
const revokeShape = z.object({ client: z.string() })

export type AgentServer = {
  stop(): void
  /** True is the kill switch: cut every client, end every write window, refuse all until false. */
  setPaused(paused: boolean): void
}

export function startAgentServer(deps: ServerDeps, path: string): Promise<AgentServer> {
  const clients = new Map<string, ClientState>()
  let confirming = false
  let lastDenied = 0
  let paused = false

  const stateFor = (client: string): ClientState => {
    let state = clients.get(client)
    if (!state) {
      state = { scope: new Set(), results: new ResultLog(), gate: new WriteGate() }
      clients.set(client, state)
    }
    return state
  }

  async function connect(raw: unknown, gone: AbortSignal): Promise<unknown> {
    const parsed = connectShape.safeParse(raw)
    if (!parsed.success || !CLIENT_NAME.test(parsed.data.client)) {
      throw new ToolError('Client name must be 1 to 32 characters: a to z, 0 to 9 and hyphens.')
    }
    const { client } = parsed.data
    const all = deps.host.profiles()
    const wanted = parsed.data.profiles ?? all.map((profile) => profile.id)
    const known = wanted.filter((id) => all.some((profile) => profile.id === id))
    if (known.length === 0 || known.length !== wanted.length) {
      throw new ToolError(`Unknown profile. Use: ${all.map((profile) => profile.id).join(', ')}`)
    }
    if (confirming) throw new ToolError('Another connection request is waiting for the user.')
    if (Date.now() - lastDenied < CONNECT_COOLDOWN_MS) throw new ToolError('Denied a moment ago. Try again later.')
    confirming = true
    const names = known.map((id) => all.find((profile) => profile.id === id)?.name ?? id)
    const allowed = await deps
      .confirmConnect(client, names, GRANT_TTL_MS / 3_600_000, parsed.data.from ?? { cwd: '', parent: '' }, gone)
      .finally(() => {
        confirming = false
      })
    if (gone.aborted) throw new ToolError('The connection closed before the user answered.')
    if (!allowed) {
      lastDenied = Date.now()
      throw new ToolError('The user denied the connection.')
    }
    const key = deps.grants.create(client, known, GRANT_TTL_MS)
    deps.saveGrants()
    return { key, profiles: known, expiresAt: Date.now() + GRANT_TTL_MS }
  }

  const open = new Map<net.Socket, { current: AgentSession | null }>()

  /** Removes the grant, cuts the client's live connections and forgets its tabs. Only ever less access. */
  function revoke(raw: unknown): { revoked: boolean } {
    const parsed = revokeShape.safeParse(raw)
    if (!parsed.success) throw new ToolError('Give the client name to revoke.')
    const { client } = parsed.data
    const revoked = deps.grants.revoke(client)
    if (revoked) deps.saveGrants()
    clients.delete(client)
    for (const [conn, session] of open) if (session.current?.client === client) conn.destroy()
    return { revoked }
  }

  async function handle(
    line: string,
    session: { current: AgentSession | null },
    gone: AbortSignal
  ): Promise<WireResponse | null> {
    let request: WireRequest
    try {
      request = requestShape.parse(JSON.parse(line))
    } catch {
      return null
    }
    const fail = (error: string): WireResponse => ({ id: request.id, ok: false, error })
    // Only less access is allowed while stopped, so a revoke still works.
    if (paused && request.tool !== 'revoke') return fail('Agents are stopped. The user must resume them in snowy.')
    try {
      if (request.tool === 'connect') return { id: request.id, ok: true, result: await connect(request.args, gone) }
      if (request.tool === 'revoke') return { id: request.id, ok: true, result: revoke(request.args) }
      if (request.tool === 'hello') {
        const hello = helloShape.safeParse(request.args)
        const grant = hello.success ? deps.grants.verify(hello.data.client, hello.data.key) : null
        if (!hello.success || !grant) return fail('Not allowed. Run: snowy connect <client-name>')
        const state = stateFor(grant.client)
        session.current = new AgentSession(randomUUID(), grant.client, new Set(grant.profiles), state.scope)
        return { id: request.id, ok: true, result: { client: grant.client, profiles: grant.profiles } }
      }
      const current = session.current
      if (!current) return fail('Not connected. Send hello first, or run: snowy connect <client-name>')
      if (!isTool(request.tool)) return fail(`Unknown tool. Known tools: ${Object.keys(TOOLS).join(', ')}`)
      const args = z.object(TOOLS[request.tool].input).strict().safeParse(request.args ?? {})
      if (!args.success) return fail(`Bad arguments: ${args.error.issues.map((i) => i.message).join('; ')}`)
      const actionId = randomUUID()
      const state = stateFor(current.client)
      const requireWrite: RequireWrite = (describe) =>
        state.gate.require(async () => {
          const what = await describe()
          const sites = tabSites(deps.host.tabs(current.scope))
          const allowed = await deps.confirmWrite(
            { client: current.client, what, sites, minutes: WRITE_WINDOW_MS / 60_000 },
            gone
          )
          if (gone.aborted) throw new ToolError('The connection closed before the user answered.')
          return allowed
        })
      const result = await callTool(deps.host, current, state.results, request.tool, args.data, requireWrite)
      if (request.tool !== 'action_status') state.results.put(actionId, result)
      return { id: request.id, ok: true, result, actionId }
    } catch (error) {
      if (error instanceof ToolError) return fail(error.message)
      console.error('agent tool failed', error)
      return fail('Internal error')
    }
  }

  const server = net.createServer((conn) => {
    const session = { current: null as AgentSession | null }
    open.set(conn, session)
    const gone = new AbortController()
    conn.on('close', () => {
      open.delete(conn)
      gone.abort()
    })
    const feed = lineSplitter((line) => {
      void handle(line, session, gone.signal).then((response) => {
        if (response && !conn.destroyed) conn.write(JSON.stringify(response) + '\n')
      })
    })
    conn.on('data', (chunk) => {
      try {
        feed(chunk)
      } catch {
        conn.destroy()
      }
    })
    conn.on('error', () => undefined)
  })

  mkdirSync(dirname(path), { recursive: true })
  chmodSync(dirname(path), 0o700)
  rmSync(path, { force: true })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, () => {
      chmodSync(path, 0o600)
      resolve({
        setPaused(next) {
          paused = next
          if (!next) return
          for (const conn of open.keys()) conn.destroy()
          for (const state of clients.values()) state.gate = new WriteGate()
        },
        // Close every client first, so quitting never leaves a live handle behind.
        stop() {
          for (const conn of open.keys()) conn.destroy()
          server.close()
          rmSync(path, { force: true })
        }
      })
    })
  })
}
