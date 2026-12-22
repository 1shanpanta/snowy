import type { ToolName } from '../../shared/tools'
import { TabRefs } from './refs'

/** The tools that put input into a page or a device, where a second try can do harm. */
const WRITES: ReadonlySet<string> = new Set<ToolName>([
  'click', 'type', 'upload_file', 'request_secret', 'device_tap', 'device_swipe', 'device_type', 'device_key'
])

export const isWrite = (tool: string): boolean => WRITES.has(tool)

type Write = {
  actionId: string
  tool: ToolName
  tabId?: unknown
  ref?: unknown
  deviceId?: unknown
  startedAt: number
  /** `unknown` is a write that ended with no answer: the input may have landed. */
  state: 'started' | 'done' | 'failed' | 'unknown'
  result?: unknown
  error?: string
}

/** The last writes of one session, kept from before they run, so a cut call can be asked about. */
export class WriteLog {
  private writes: Write[] = []

  constructor(private cap = 10) {}

  /** Never the text of a `type`: only what names the target. */
  begin(actionId: string, tool: ToolName, { tabId, ref, deviceId }: Record<string, unknown>): Write {
    const write: Write = { actionId, tool, tabId, ref, deviceId, startedAt: Date.now(), state: 'started' }
    this.writes = [write, ...this.writes].slice(0, this.cap)
    return write
  }

  /** The newest first. */
  latest(): object {
    const writes = this.writes.map(({ startedAt, ...write }) => ({
      ...write,
      secondsAgo: Math.round((Date.now() - startedAt) / 1000)
    }))
    const unsure = this.writes.some(({ state }) => state === 'started' || state === 'unknown')
    const note = 'An action that is started or unknown may have run. Read the page, and do not repeat it before you know.'
    return { writes, ...(unsure ? { note } : {}) }
  }
}

/** One connection of an agent session. It can touch only its `tabs`, inside the profiles it was granted. */
export class AgentSession {
  constructor(
    /** The session id the agent sent, or '' for none. */
    readonly id: string,
    readonly client: string,
    /** The server replaces it when the grant changes while this connection is live. */
    public profiles: ReadonlySet<string>,
    /** The tabs this session opened. Kept for its reconnects, so a dropped connection does not orphan them. */
    readonly scope: Set<string> = new Set(),
    /** The tabs the user shared with the client. One set for all its sessions. */
    readonly shared: Set<string> = new Set(),
    /** The writes of this session. Kept for its reconnects too. */
    readonly writes: WriteLog = new WriteLog(),
    /** The refs of every tab. One for all agents. */
    readonly refs: TabRefs = new TabRefs()
  ) {}

  get tabs(): Set<string> {
    return new Set([...this.scope, ...this.shared])
  }

  allows(tabId: string): boolean {
    return this.tabs.has(tabId)
  }
}

/** Keeps the latest results by action ID, so an agent can ask what happened after a dropped call. */
export class ResultLog {
  private results = new Map<string, unknown>()

  constructor(private cap = 200) {}

  put(actionId: string, result: unknown): void {
    this.results.set(actionId, result)
    if (this.results.size > this.cap) {
      const oldest = this.results.keys().next().value
      if (oldest !== undefined) this.results.delete(oldest)
    }
  }

  get(actionId: string): { found: boolean; result?: unknown } {
    return this.results.has(actionId) ? { found: true, result: this.results.get(actionId) } : { found: false }
  }
}
