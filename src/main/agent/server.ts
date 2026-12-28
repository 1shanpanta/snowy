import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, rmSync } from 'node:fs'
import net from 'node:net'
import { dirname } from 'node:path'
import { z } from 'zod'
import { isTool, TOOLS, type ToolName, type WireRequest, type WireResponse } from '../../shared/tools'
import type { Mention } from '../../shared/mentions'
import type { RecipeRun } from '../../shared/recipes'
import type { ActivityEntry } from '../../shared/activity'
import { clip } from '../../shared/clip'
import { localPort } from '../../shared/local'
import { CWD_MAX, lineSplitter, MAX_LINE } from '../../shared/socket'
import type { AgentInfo, Question, Reply } from '../../shared/types'
import { ActionLog } from './action-log'
import { type Attachment, type AttachResult, AttachmentStore } from './attachments'
import { newTurns, type Turns, Unanswered, WRITE_WINDOW_MS, WriteGate } from './gate'
import { CLIENT_NAME, type GrantStore } from './grants'
import { Inbox, type InboxItem } from './inbox'
import { MentionBoard } from './mentions'
import { RecipeRuns, type RecipeLibrary } from './recipes'
import { Pacer } from './pacer'
import { QuestionBoard } from './questions'
import { TabRefs } from './refs'
import { AgentSession, isWrite, ResultLog, WriteLog } from './session'
import { carriesData, siteFacts } from './sites'
import type { Stops } from './stops'
import type { RequireDevice } from './device-tools'
import { ToolError } from './tool-error'
import { callTool, type Host, type RequireWrite, type SecretField, type TabInfo } from './tools'
import { WaitBoard } from './waits'

const GRANT_TTL_MS = 12 * 3_600_000
const CONNECT_COOLDOWN_MS = 10_000
const SECRET_COOLDOWN_MS = 30_000
const MAX_SESSIONS = 32
/** Tools on a tab whose reply holds nothing of its page, or filters it itself. */
const UNWATCHED = new Set<ToolName>(['close_tab', 'request_secret', 'request_human', 'console_log', 'network_log'])
const TAKEN = 'The user took over this tab. Nothing was done. Call request_human with only this tabId to wait until they hand it back.'

/** It is Unanswered, so a call on another tab that waits on the same card asks for itself. */
class TakenOver extends Unanswered {
  constructor() {
    super(TAKEN)
  }
}

// Refuses '', which stands for a hello with no session id.
const SESSION_ID = /^[A-Za-z0-9._-]{1,100}$/

/**
 * Adds the sites one call shows the agent to `read`, the newest last: the site of its tab, and those its
 * reply names. `reply` is absent before the call runs.
 */
function noteRead(read: Set<string>, tool: ToolName, tabUrl: string | undefined, reply?: unknown): void {
  // A navigate replies with the new page only, so the page it leaves was not read.
  if (tool === 'close_tab' || tool === 'request_human' || (tool === 'navigate' && reply === undefined)) return
  const { url, items = [] } = (reply ?? {}) as { url?: string; items?: { url: string }[] }
  const listed = tool === 'list_tabs' && Array.isArray(reply) ? (reply as { url: string }[]) : items
  const sites = [tabUrl, url, ...listed.map((page) => page.url)].map((page) => {
    if (page === undefined || localPort(page) !== null) return ''
    return page.startsWith('file:') ? 'a local file' : siteFacts(page).host
  })
  if (tool === 'read_attachment' && reply !== undefined) sites.push('an attached file')
  if (tool === 'device_screenshot' && reply !== undefined) sites.push('a device screen')
  for (const site of sites.filter(Boolean)) {
    read.delete(site)
    read.add(site)
  }
}

/** The calls that touch no page and only wait for the user. */
const WAITS: Record<string, string | undefined> = {
  ask_user: 'asking you a question',
  wait_for_signin: 'waiting on you: sign in',
  request_secret: 'waiting on you: secret',
  request_human: 'waiting on you: help'
}
const isWait = (step: string): boolean => Object.values(WAITS).includes(step)

/** A short line for Home: what the agent is doing right now. */
function stepText(tool: string, args: Record<string, unknown>): string {
  const wait = WAITS[tool]
  if (wait) return wait
  if (tool === 'new_tab' || tool === 'navigate') {
    try {
      return `${tool} ${new URL(String(args['url'])).hostname}`
    } catch {
      return tool
    }
  }
  return tool === 'find' ? `find "${clip(String(args['query']), 30)}"` : tool
}

export type ServerDeps = {
  host: Host
  /** Where refs start. A different number on each run, so a ref from before a restart fits no element. */
  firstRef: number
  grants: GrantStore
  saveGrants(): void
  /** What was stopped when the app last ran. */
  stops: Stops
  saveStops(stops: Stops): void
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
  /**
   * Asks the user to type a secret. Resolves with the value, or null when the user cancels or the
   * agent goes away. The value goes into the page and nowhere else.
   */
  askSecret(request: SecretRequest, gone: AbortSignal): Promise<string | null>
  /** The recipe files the user saved, read fresh on each call so an edit shows at once. */
  recipes(): RecipeLibrary
  /** Called when anything Home shows has changed: agents, steps, questions. */
  onChange(): void
}

export type SecretRequest = SecretField & { client: string }

export type WriteRequest = {
  client: string
  what: string
  sites: string[]
  minutes: number
  /** The guarded site this approval covers, or null when it covers the one host in `sites`. */
  guard: string | null
  /** The name of the device this approval covers, or null for a window on tabs. */
  device: string | null
  /** For an open: what a link would carry, the newest first, without the target. Null for any other action. */
  from: string[] | null
  /** The kind of sensitive site that this open is for, or null. */
  sensitive: string | null
}

/** What the program says about itself. snowy cannot check it, so the box labels it as a claim. */
export type ConnectOrigin = { cwd: string; parent: string }

/** What one session of a client holds alone. */
type SessionState = {
  /** The tabs it opened. */
  scope: Set<string>
  /** One per ordinary host, guarded site, link target and device, so an approval never reaches another. */
  gates: Map<string, WriteGate>
  writes: WriteLog
}

type ClientState = {
  /** The tabs the user shared with the client. */
  shared: Set<string>
  /** By session id, the least recently used first. */
  sessions: Map<string, SessionState>
  /** By the same keys as the gates, but all `act` gates share one, and so do all `open` gates. */
  turns: Map<string, Turns>
  /** The sites the agent has read. Per client, because a caller picks its session id. */
  read: Set<string>
  results: ResultLog
  pacer: Pacer
  /** True while a secret card is open for this client, so an agent cannot stack cards. */
  secretOpen: boolean
  /** When the user last cancelled a secret card, so a refusal is not asked again at once. */
  secretCancelledAt: number
}

/** One socket connection. `gone` aborts when the connection closes or the user takes its access away. */
type Link = { current: AgentSession | null; gone: AbortController }

/** Ends every write window the client holds, and every denial cooldown. */
function closeWindows(state: ClientState): void {
  for (const session of state.sessions.values()) session.gates.clear()
  // The queues stay, so a card that is open now still holds the next one back.
  for (const turns of state.turns.values()) turns.deniedAt = -Infinity
}

/** Gets or makes a session, and moves it to the newest end. */
function useSession(state: ClientState, id: string): SessionState {
  const session = state.sessions.get(id) ?? { scope: new Set<string>(), gates: new Map<string, WriteGate>(), writes: new WriteLog() }
  state.sessions.delete(id)
  state.sessions.set(id, session)
  return session
}

/** The shared tabs of a client and the tabs of each of its sessions. */
function tabSets(state: ClientState): Set<string>[] {
  return [state.shared, ...[...state.sessions.values()].map((session) => session.scope)]
}

/** A reply over the line limit would end the connection at the other side, so it becomes an error. */
function replyLine(response: WireResponse): string {
  const line = JSON.stringify(response)
  if (line.length <= MAX_LINE) return line
  return JSON.stringify({ id: response.id, ok: false, error: 'The reply is too big to send.' })
}

const requestShape = z.object({ id: z.number().int(), tool: z.string(), args: z.unknown().optional() })
const connectShape = z.object({
  client: z.string(),
  profiles: z.array(z.string()).optional(),
  // A deep folder keeps its end, which holds the name the card shows.
  from: z
    .object({
      cwd: z.string().transform((cwd) => cwd.slice(-CWD_MAX)),
      parent: z.string().transform((parent) => clip(parent, 100, '...'))
    })
    .optional()
})
const helloShape = z.object({ client: z.string(), key: z.string(), session: z.string().optional() })
const revokeShape = z.object({ client: z.string() })

export type AgentServer = {
  stop(): void
  /** True is the kill switch: cut every client, end every write window, refuse all until false. */
  setPaused(paused: boolean): void
  /** Stops or resumes one agent. A stopped agent is cut now and refused until resumed. */
  setClientStopped(client: string, stopped: boolean): void
  /** Ends one agent's access: removes the grant and cuts its connections. False when it had none. */
  revokeClient(client: string): boolean
  /** Adds a space to an agent's grant, for its live connections too. The expiry stays. False when it cannot. */
  addProfile(client: string, profile: string): boolean
  /** The user deleted a space: it leaves every grant, and an agent with no space left is revoked. */
  dropProfile(profile: string): void
  /** The user says an agent that waits for a sign-in may go on. False when it was not waiting. */
  releaseWait(client: string): boolean
  /** Every agent that has access, for Home. */
  agents(): AgentInfo[]
  /** Lets an agent use one of the user's own tabs, or takes it back. False when the grant does not cover the tab. */
  setShared(client: string, tabId: string, shared: boolean): boolean
  /** The agents that can use this tab now. */
  sharedWith(tabId: string): string[]
  /** Of those, the agents that are not stopped or paused and still have a grant. None while the user has the tab. */
  activeClients(tabId: string): string[]
  /**
   * Takes a tab over for the user, or hands it back. No agent can read or act on a taken tab.
   * False when there is nothing to take, because no agent can use the tab.
   */
  setTaken(tabId: string, on: boolean): boolean
  isTaken(tabId: string): boolean
  /** Drops what is held for a tab that is gone. */
  tabClosed(tabId: string): void
  /** Gives one agent a file the user approved. `file.path` must already be a checked real path. */
  attach(client: string, file: { path: string; size: number }): AttachResult
  /** The files attached to one agent. */
  attached(client: string): Attachment[]
  questions(): Question[]
  /** What agents mentioned, newest first. */
  mentions(): Mention[]
  /** Where each agent is in each recipe it reported. */
  recipeRuns(): RecipeRun[]
  /** What the agents did, newest first. */
  activity(count?: number): ActivityEntry[]
  /** How many actions were ever logged. */
  activityTotal(): number
  answer(id: string, reply: Reply): boolean
  /**
   * Puts something the user sent in an agent's inbox. False when the agent has no access to the
   * tab's profile, is stopped, or the agents are paused: then nothing is stored.
   */
  send(client: string, profileId: string, item: Omit<InboxItem, 'sentAt'>): boolean
}

export function startAgentServer(deps: ServerDeps, path: string): Promise<AgentServer> {
  const clients = new Map<string, ClientState>()
  let confirming = false
  let lastDenied = 0
  let paused = deps.stops.paused
  const board = new QuestionBoard(() => deps.onChange())
  const waits = new WaitBoard(() => deps.onChange())
  const mentions = new MentionBoard(() => deps.onChange())
  const runs = new RecipeRuns(() => deps.onChange())
  const actions = new ActionLog(() => deps.onChange())
  /** `steps` holds one line per call that runs, the newest last. */
  const activity = new Map<string, { steps: string[]; lastAt: number }>()
  // Home lists only agents with a grant, so a stop with no grant left could never be resumed.
  const known = new Set(deps.grants.list().map((grant) => grant.client))
  const stopped = new Set(deps.stops.clients.filter((client) => known.has(client)))
  const saveStops = () => deps.saveStops({ paused, clients: [...stopped] })
  const inbox = new Inbox()
  /** The tabs the user has now. Each controller aborts when its tab is handed back. */
  const taken = new Map<string, AbortController>()
  /** How often each tab was taken, so a call from before a short takeover does not go on after it. */
  const takeovers = new Map<string, number>()
  const refs = new TabRefs(deps.firstRef)
  const attachments = new AttachmentStore()

  /** Marks the client as active now, and returns its running steps. */
  const note = (client: string): string[] => {
    const steps = activity.get(client)?.steps ?? []
    activity.set(client, { steps, lastAt: Date.now() })
    deps.onChange()
    return steps
  }

  const stateFor = (client: string): ClientState => {
    let state = clients.get(client)
    if (!state) {
      state = {
        shared: new Set(),
        sessions: new Map(),
        turns: new Map(),
        read: new Set(),
        results: new ResultLog(),
        pacer: new Pacer(),
        secretOpen: false,
        secretCancelledAt: 0
      }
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
    if (stopped.has(client)) throw new ToolError('This agent was stopped by the user. The user can resume it in snowy.')
    const all = deps.host.profiles()
    const wanted = parsed.data.profiles ?? all.map((profile) => profile.id)
    const known = wanted.filter((id) => all.some((profile) => profile.id === id))
    if (known.length === 0 || known.length !== wanted.length) {
      throw new ToolError(`Unknown profile. Use: ${all.map((profile) => profile.id).join(', ')}`)
    }
    if (confirming) throw new ToolError('Another connection request is waiting for the user.')
    if (Date.now() - lastDenied < CONNECT_COOLDOWN_MS) throw new ToolError('Denied a moment ago. Try again later.')
    if (gone.aborted) throw new Unanswered()
    confirming = true
    const names = known.map((id) => all.find((profile) => profile.id === id)?.name ?? id)
    const allowed = await deps
      .confirmConnect(client, names, GRANT_TTL_MS / 3_600_000, parsed.data.from ?? { cwd: '', parent: '' }, gone)
      .finally(() => {
        confirming = false
      })
    if (gone.aborted) throw new Unanswered()
    if (!allowed) {
      lastDenied = Date.now()
      throw new ToolError('The user denied the connection.')
    }
    const key = deps.grants.create(client, known, GRANT_TTL_MS)
    // A new approval replaces the old one, for the connections that are open now too.
    narrow(client, known)
    const state = clients.get(client)
    if (state) closeWindows(state)
    deps.saveGrants()
    return { key, profiles: known, expiresAt: Date.now() + GRANT_TTL_MS }
  }

  const open = new Map<net.Socket, Link>()

  /** The ids of the sessions of a client that have a connection now. */
  const connectedSessions = (client: string): Set<string> =>
    new Set([...open.values()].flatMap(({ current }) => (current?.client === client ? [current.id] : [])))

  /** False when the client is at its cap and every session is connected. */
  function makeRoom(state: ClientState, client: string, id: string): boolean {
    if (state.sessions.has(id) || state.sessions.size < MAX_SESSIONS) return true
    const connected = connectedSessions(client)
    const idle = [...state.sessions.keys()].find((key) => !connected.has(key))
    if (idle === undefined) return false
    state.sessions.delete(idle)
    return true
  }

  /** Cuts one client, or all. It aborts first, so a call that waits stops now and not when the socket has closed. */
  function cut(client?: string): void {
    for (const [conn, link] of open) {
      if (client !== undefined && link.current?.client !== client) continue
      link.gone.abort()
      conn.destroy()
    }
  }

  /** Puts what a client holds now inside the spaces of its grant: its live connections and its tabs. */
  function narrow(client: string, profiles: string[]): void {
    for (const link of open.values()) if (link.current?.client === client) link.current.profiles = new Set(profiles)
    const state = clients.get(client)
    if (!state) return
    for (const set of tabSets(state)) {
      for (const tab of deps.host.tabs(set)) if (!profiles.includes(tab.profile)) set.delete(tab.id)
    }
  }

  /** Cuts the client's live connections and forgets its tabs and everything it left behind. */
  function forget(client: string): void {
    clients.delete(client)
    stopped.delete(client)
    activity.delete(client)
    attachments.clear(client)
    board.drop(client)
    inbox.drop(client)
    mentions.drop(client)
    runs.drop(client)
    cut(client)
    deps.onChange()
  }

  /** Call it after access is cut, never before: a failed write must not leave an agent connected. */
  function saveCut(): void {
    try {
      deps.saveGrants()
      // A revoked client is not stopped any more.
      saveStops()
    } catch (error) {
      throw new ToolError('Access was cut, but snowy could not save that. It can return after a restart.', {
        cause: error
      })
    }
  }

  /** Removes the grant and cuts the client. Only ever less access. */
  function revokeClient(client: string): boolean {
    const revoked = deps.grants.revoke(client)
    forget(client)
    if (revoked) saveCut()
    return revoked
  }

  function revoke(raw: unknown): { revoked: boolean } {
    const parsed = revokeShape.safeParse(raw)
    if (!parsed.success) throw new ToolError('Give the client name to revoke.')
    return { revoked: revokeClient(parsed.data.client) }
  }

  async function handle(line: string, link: Link): Promise<WireResponse | null> {
    const gone = link.gone.signal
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
        // A stop cuts the client a connection has now, so a connection never changes its client.
        if (link.current) return fail('This connection is signed in already. Open a new one.')
        const hello = helloShape.safeParse(request.args)
        const grant = hello.success ? deps.grants.verify(hello.data.client, hello.data.key) : null
        if (!hello.success || !grant) return fail('Not allowed. Run: snowy connect <client-name>')
        if (stopped.has(grant.client)) return fail('This agent was stopped by the user. The user can resume it in snowy.')
        const id = hello.data.session
        if (id !== undefined && !SESSION_ID.test(id)) {
          return fail('Session id must be 1 to 100 characters: letters, digits, dots, underscores and hyphens.')
        }
        const state = stateFor(grant.client)
        if (!makeRoom(state, grant.client, id ?? '')) {
          return fail(`${MAX_SESSIONS} sessions of this agent are connected. Close one, then try again.`)
        }
        const { scope, writes } = useSession(state, id ?? '')
        link.current = new AgentSession(id ?? '', grant.client, new Set(grant.profiles), scope, state.shared, writes, refs)
        note(grant.client)
        return { id: request.id, ok: true, result: { client: grant.client, profiles: grant.profiles } }
      }
      const current = link.current
      if (!current) return fail('Not connected. Send hello first, or run: snowy connect <client-name>')
      // A connection can outlive its grant. The abort also closes it, once this answer is out.
      const stillGranted = () => {
        if (deps.grants.live(current.client)) return
        link.gone.abort()
        throw new ToolError('Access ended. Run: snowy connect <client-name>')
      }
      stillGranted()
      if (!isTool(request.tool)) return fail(`Unknown tool. Known tools: ${Object.keys(TOOLS).join(', ')}`)
      const args = z.object(TOOLS[request.tool].input).strict().safeParse(request.args ?? {})
      if (!args.success) return fail(`Bad arguments: ${args.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(': ')).join('; ')}`)
      const actionId = randomUUID()
      const state = stateFor(current.client)
      const session = useSession(state, current.id)
      const gateFor = (key: string, turnsKey = key): WriteGate => {
        const turns = state.turns.get(turnsKey) ?? newTurns()
        state.turns.set(turnsKey, turns)
        const gate = session.gates.get(key) ?? new WriteGate(Date.now, turns)
        session.gates.set(key, gate)
        return gate
      }
      /** A card for an agent that has gone would wait for nobody, so none opens. */
      const approve = async (request: Pick<WriteRequest, 'what' | 'sites' | 'guard' | 'device' | 'from' | 'sensitive'>): Promise<boolean> => {
        if (gone.aborted) throw new Unanswered()
        const full = { client: current.client, minutes: WRITE_WINDOW_MS / 60_000, ...request }
        const allowed = await deps.confirmWrite(full, gone)
        if (gone.aborted) throw new Unanswered()
        return allowed
      }
      let approval: ActivityEntry['approval']
      const tabId = String((args.data as Record<string, unknown>)['tabId'])
      // Not for a private tab: the refusal would tell that it exists.
      const mine = request.tool !== 'request_human' && current.allows(tabId)
      const takenBefore = takeovers.get(tabId) ?? 0
      const userTook = (): boolean => mine && (taken.has(tabId) || (takeovers.get(tabId) ?? 0) !== takenBefore)
      const refuseTaken = (): void => {
        if (userTook()) throw new TakenOver()
      }
      const requireWrite: RequireWrite = async (describe, { host, guard }) => {
        // One queue for all ordinary hosts, so a denial cannot be dodged with another host.
        const gate = guard ? gateFor(`site ${guard}`) : gateFor(`act ${host}`, 'act')
        approval = await gate.require(async () => {
          refuseTaken()
          const what = await describe()
          refuseTaken()
          const sites = [guard ?? host].filter(Boolean)
          return approve({ what, sites, guard, device: null, from: null, sensitive: null })
        })
      }
      const requireDevice: RequireDevice = async (what, device) => {
        approval = await gateFor(`device ${device.id}`).require(() =>
          approve({ what, sites: [], guard: null, device: device.name, from: null, sensitive: null })
        )
      }
      /** False for a sensitive site that the user did not approve for this session. It makes no gate. */
      const cleared = (url: string): boolean => {
        const { sensitive } = siteFacts(url)
        return !sensitive || session.gates.get(`open ${sensitive.site}`)?.open === true
      }
      /** One gate for a link and for a read, so a site never gets two cards. */
      const askOpen = async (url: string, from: string[]): Promise<void> => {
        const { host, sensitive } = siteFacts(url)
        const site = sensitive?.site ?? host
        // One queue for all hosts, so a denial cannot be dodged with another host.
        approval = await gateFor(`open ${site}`, 'open').require(async () => {
          refuseTaken()
          return approve({ what: url, sites: [site], guard: null, device: null, from, sensitive: sensitive?.kind ?? null })
        })
        stillGranted()
      }
      /** Asks before a sensitive site loads, or before a link can carry what the agent read to another site. */
      const requireOpen = async (url: string): Promise<void> => {
        if (localPort(url) !== null) return
        const { host, guard, sensitive } = siteFacts(url)
        const from = carriesData(url) ? [...state.read].filter((site) => site !== host).reverse() : []
        if (!sensitive) {
          if (from.length === 0) return
          // With a write window for the target the agent can already type the data there.
          if (!guard && session.gates.get(`act ${host}`)?.open) {
            approval = 'window'
            return
          }
        }
        await askOpen(url, from)
      }
      const askUser = (text: string, options: string[], card?: { tabId: string; timeoutMs: number }) =>
        board.ask(current.client, text, options, gone, card)
      const askSecret = async (field: SecretField): Promise<string | null> => {
        if (gone.aborted) return null
        refuseTaken()
        if (state.secretOpen) throw new ToolError('A secret request is already open. Wait for the user.')
        if (Date.now() - state.secretCancelledAt < SECRET_COOLDOWN_MS) {
          throw new ToolError('The user cancelled a moment ago. Try again later.')
        }
        state.secretOpen = true
        try {
          const value = await deps.askSecret({ client: current.client, ...field }, gone)
          if (value === null && !gone.aborted) state.secretCancelledAt = Date.now()
          if (value !== null) approval = 'card'
          stillGranted()
          return value
        } finally {
          state.secretOpen = false
        }
      }
      const write = isWrite(request.tool) ? current.writes.begin(actionId, request.tool, args.data) : null
      const record = actions.begin(current, request.tool, args.data, deps.host)
      const step = stepText(request.tool, args.data)
      const steps = note(current.client)
      steps.push(step)
      deps.onChange()
      const tabUrl = () => (current.allows(tabId) ? deps.host.tabs([tabId])[0]?.url : undefined)
      let result: unknown
      let failure: string | undefined
      let unwatch = (): void => undefined
      try {
        refuseTaken()
        const url = tabUrl()
        // Awaits only for a card: an await lets the next call move the tab before this one counts it as read.
        // A navigate leaves the page, and requireOpen checks where it goes.
        if (url !== undefined && !cleared(url) && request.tool !== 'close_tab' && request.tool !== 'navigate') {
          await askOpen(url, [])
          refuseTaken()
        }
        noteRead(state.read, request.tool, tabUrl())
        // The tab can move to a sensitive site and away again while the call runs.
        const seen: string[] = []
        const see = (_event: unknown, to: string) => void seen.push(to)
        const watched = !UNWATCHED.has(request.tool) && current.allows(tabId)
        const wc = watched ? deps.host.wc(tabId) : undefined
        wc?.on('did-navigate', see)
        unwatch = () => void wc?.off('did-navigate', see)
        result = await callTool(deps.host, current, state.results, request.tool, args.data, {
          cleared,
          requireWrite,
          requireOpen,
          requireDevice,
          pace: async (site, guarded) => {
            await state.pacer.pace(site, guarded)
            stillGranted()
          },
          askUser,
          refuseTaken,
          takenSignal: (id) => taken.get(id)?.signal,
          beginWait: () => waits.begin(current.client),
          gone,
          askSecret,
          takeInbox: () => inbox.take(current.client),
          mention: (draft) => mentions.add(current.client, draft),
          recipes: {
            library: () => deps.recipes(),
            current: (name) => runs.current(current.client, name),
            record: (recipe, step) => runs.record(current.client, recipe, step)
          },
          attachments: {
            list: () => attachments.list(current.client),
            find: (name) => attachments.find(current.client, name)
          }
        })
        const landed = watched ? [...seen, tabUrl()].find((to) => to !== undefined && !cleared(to)) : undefined
        const hidden = landed === undefined ? null : siteFacts(landed).sensitive
        // Not an error: the action is done, and an error would say it was not.
        if (hidden) {
          const { status } = result as { status?: string }
          result = {
            ...(request.tool === 'wait_for_signin' ? { status } : {}),
            hidden: `The tab went to ${hidden.site}, a ${hidden.kind} site, so its page is not shown. Call read_page to ask the user.`
          }
        }
        if (request.tool === 'list_tabs') {
          result = (result as TabInfo[]).map((tab) => {
            if (taken.has(tab.id)) return { ...tab, url: '', title: '' }
            return cleared(tab.url) ? tab : { ...tab, url: new URL(tab.url).origin, title: '' }
          })
        }
        const took = userTook()
        if (took) {
          if (!write && request.tool !== 'navigate') throw new TakenOver()
          if (!UNWATCHED.has(request.tool)) result = { hidden: 'The user took over this tab, so its page is not shown. The action ran.' }
        }
        // Both, because the page can move or close while the call runs.
        if (!hidden && !took) noteRead(state.read, request.tool, tabUrl(), result)
        // Only here: the tab can move to a sensitive site while the picture is taken.
        const { save } = args.data as { save?: string }
        if (request.tool === 'screenshot' && save && !hidden) {
          const { image } = result as { image: string }
          try {
            result = { ...(result as object), path: deps.host.saveShot(current.client, save, image) }
          } catch (error) {
            console.error('screenshot save failed', error)
            throw new ToolError('Could not save the picture.')
          }
        }
        if (write) Object.assign(write, { state: 'done', result })
      } catch (error) {
        // A refusal with no cause came before any input. After any other error the input may have landed.
        const refused = error instanceof ToolError && error.cause === undefined
        // An error can quote the page too, such as the name of what covers an element.
        let thrown = error
        if (userTook()) {
          thrown = write && !refused ? new ToolError('The user took over this tab. The action may have run.', { cause: error }) : new TakenOver()
        }
        failure = thrown instanceof ToolError ? thrown.message : 'Internal error'
        if (write) Object.assign(write, { state: refused ? 'failed' : 'unknown', error: failure })
        throw thrown
      } finally {
        unwatch()
        record({ approval, error: failure, result })
        steps.splice(steps.indexOf(step), 1)
        // A revoked client has no activity left to update.
        if (activity.get(current.client)?.steps === steps) note(current.client)
      }
      const bulky = request.tool === 'screenshot' || request.tool === 'device_screenshot'
      if (request.tool !== 'action_status' && !bulky) state.results.put(actionId, result)
      return { id: request.id, ok: true, result, actionId }
    } catch (error) {
      if (error instanceof ToolError) return fail(error.message)
      console.error('agent tool failed', error)
      return fail(isWrite(request.tool) ? 'Internal error. The action may have run, so read the page before you repeat it.' : 'Internal error')
    }
  }

  const server = net.createServer((conn) => {
    const link: Link = { current: null, gone: new AbortController() }
    open.set(conn, link)
    conn.on('close', () => {
      open.delete(conn)
      link.gone.abort()
      deps.onChange()
    })
    const feed = lineSplitter((line) => {
      void handle(line, link).then((response) => {
        if (!response || conn.destroyed) return
        conn.write(replyLine(response) + '\n')
        if (link.gone.signal.aborted) conn.end()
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
  const holders = (tabId: string): string[] =>
    [...clients].filter(([, state]) => tabSets(state).some((set) => set.has(tabId))).map(([client]) => client)

  const activeClients = (tabId: string): string[] =>
    paused || taken.has(tabId) ? [] : holders(tabId).filter((client) => !stopped.has(client) && deps.grants.live(client))

  function setTaken(tabId: string, on: boolean): boolean {
    const held = taken.get(tabId)
    if (on === (held !== undefined)) return true
    if (held) {
      taken.delete(tabId)
      held.abort()
      for (const question of board.list()) {
        if (question.tabId === tabId) board.answer(question.id, { kind: 'choice', text: 'Done' })
      }
    } else {
      if (activeClients(tabId).length === 0) return false
      taken.set(tabId, new AbortController())
      takeovers.set(tabId, (takeovers.get(tabId) ?? 0) + 1)
    }
    deps.onChange()
    return true
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, () => {
      chmodSync(path, 0o600)
      resolve({
        setPaused(next) {
          paused = next
          if (next) {
            cut()
            for (const state of clients.values()) closeWindows(state)
            attachments.clear()
            board.drop()
            runs.drop()
            deps.onChange()
          }
          saveStops()
        },
        setClientStopped(client, stop) {
          if (stop) {
            stopped.add(client)
            const state = clients.get(client)
            if (state) closeWindows(state)
            attachments.clear(client)
            board.drop(client)
            runs.drop(client)
            cut(client)
          } else {
            stopped.delete(client)
          }
          deps.onChange()
          saveStops()
        },
        revokeClient,
        addProfile(client, profile) {
          if (!deps.host.profiles().some((known) => known.id === profile)) return false
          if (!deps.grants.addProfile(client, profile)) return false
          deps.saveGrants()
          for (const { current } of open.values()) {
            if (current?.client === client) current.profiles = new Set([...current.profiles, profile])
          }
          deps.onChange()
          return true
        },
        dropProfile(profile) {
          for (const client of deps.grants.dropProfile(profile)) {
            deps.grants.revoke(client)
            forget(client)
          }
          for (const grant of deps.grants.list()) narrow(grant.client, grant.profiles)
          mentions.dropProfile(profile)
          saveCut()
        },
        agents() {
          return deps.grants
            .list()
            // A stopped agent stays listed past its expiry, so the user can still resume or revoke it.
            .filter((grant) => grant.expiresAt > Date.now() || stopped.has(grant.client))
            .map((grant) => {
              const sessions = connectedSessions(grant.client).size
              const state = clients.get(grant.client)
              const tabs = new Set(state ? tabSets(state).flatMap((set) => [...set]) : [])
              return {
                client: grant.client,
                profiles: grant.profiles,
                connected: sessions > 0,
                sessions,
                step: activity.get(grant.client)?.steps.at(-1) ?? null,
                // Every step, because one session can wait while another one clicks.
                working: activity.get(grant.client)?.steps.some((step) => !isWait(step)) ?? false,
                tabs: deps.host.tabs(tabs).length,
                lastAt: activity.get(grant.client)?.lastAt ?? 0,
                stopped: stopped.has(grant.client),
                waiting: waits.kindOf(grant.client),
                inbox: inbox.count(grant.client)
              }
            })
        },
        releaseWait: (client) => waits.release(client),
        send(client, profileId, item) {
          const grant = deps.grants.live(client)
          if (!grant || !grant.profiles.includes(profileId) || stopped.has(client) || paused) return false
          inbox.push(client, item)
          deps.onChange()
          return true
        },
        setShared(client, tabId, shared) {
          const grant = deps.grants.live(client)
          const tab = deps.host.tabs([tabId])[0]
          if (!grant || !tab || !grant.profiles.includes(tab.profile)) return false
          const state = stateFor(client)
          if (shared) state.shared.add(tabId)
          else {
            for (const set of tabSets(state)) set.delete(tabId)
            board.drop(client, tabId)
          }
          deps.onChange()
          return true
        },
        sharedWith: holders,
        activeClients,
        setTaken,
        isTaken: (tabId) => taken.has(tabId),
        tabClosed(tabId) {
          // The count stays: a call that still runs must see that the user had the tab.
          const held = taken.get(tabId)
          taken.delete(tabId)
          held?.abort()
          board.drop(undefined, tabId)
        },
        attach(client, file) {
          if (!deps.grants.live(client) || paused || stopped.has(client)) return { ok: false, error: `${client} cannot receive files now.` }
          return attachments.add(client, file)
        },
        attached: (client) => attachments.list(client),
        questions: () => board.list(),
        mentions: () => mentions.list(),
        recipeRuns: () => runs.list(),
        activity: (count) => actions.list(count),
        activityTotal: () => actions.total,
        answer(id, reply) {
          const tabId = board.list().find((question) => question.id === id)?.tabId
          if (!board.answer(id, reply)) return false
          // Only an answer hands a tab back. A timeout, stop or revoke does not.
          if (tabId !== undefined && !board.list().some((question) => question.tabId === tabId)) setTaken(tabId, false)
          return true
        },
        // Close every client first, so quitting never leaves a live handle behind.
        stop() {
          cut()
          server.close()
          rmSync(path, { force: true })
        }
      })
    })
  })
}
