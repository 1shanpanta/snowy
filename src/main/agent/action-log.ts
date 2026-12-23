import type { ActivityEntry } from '../../shared/activity'
import { clip } from '../../shared/clip'
import type { ToolName } from '../../shared/tools'
import { plain } from '../plain'
import type { AgentSession } from './session'
import type { Host } from './tools'

const KEPT = 1000

/** An allowlist, so an argument of a new tool is hidden until someone adds it here. */
const AS_IS = new Set([
  'tabId', 'ref', 'profile', 'deviceId', 'submit', 'errorsOnly', 'name', 'kind', 'key', 'step', 'timeout', 'ms',
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'actionId', 'save', 'offset', 'limit', 'hidden'
])

const safe = (text: string, max: number): string => clip(plain(text), max, '...')

function size(value: unknown): string {
  const [count, unit] = Array.isArray(value) ? [value.length, 'item'] : [String(value).length, 'character']
  return `${count} ${unit}${count === 1 ? '' : 's'}`
}

/** A query or hash can hold a token, on this machine too: a local login can have `?code=`. */
function cleanUrl(text: string): string {
  if (!URL.canParse(text)) return size(text)
  const { protocol, host, pathname, search, hash } = new URL(text)
  // The path of a data: or javascript: address is its whole content.
  if (!['http:', 'https:', 'file:'].includes(protocol)) return protocol
  return safe(`${protocol}//${host}${pathname}`, 300) + (search || hash ? '?...' : '')
}

function safeArg(key: string, value: unknown): unknown {
  if (key === 'url') return cleanUrl(String(value))
  if (!AS_IS.has(key)) return size(value)
  return typeof value === 'string' ? safe(value, 200) : value
}

type Outcome = { approval: ActivityEntry['approval']; error: string | undefined; result: unknown }

/** What every agent did, kept in memory only. */
export class ActionLog {
  /** How many entries were ever added. */
  total = 0
  private entries: ActivityEntry[] = []
  /** The element names of each tab, from its last outline, with the address the tab had then. */
  private names = new Map<string, { url: string; byRef: Map<number, string> }>()

  constructor(private onChange: () => void) {}

  /** Call before a tool runs, and what it returns when the call ends. */
  begin(session: AgentSession, tool: ToolName, args: Record<string, unknown>, host: Pick<Host, 'tabs'>) {
    const at = Date.now()
    const tabId = typeof args['tabId'] === 'string' ? args['tabId'] : null
    // A call with the id of a private tab must not put its address or names in the log.
    const address = (): string | undefined =>
      tabId !== null && session.allows(tabId) ? host.tabs([tabId])[0]?.url : undefined
    const before = address()
    const known = tabId === null ? undefined : this.names.get(tabId)
    // A ref means nothing on another page.
    const target = before !== undefined && known?.url === before ? known.byRef.get(Number(args['ref'])) : undefined

    return ({ approval, error, result }: Outcome): void => {
      const after = address()
      if (tabId !== null && after !== undefined && !error && (tool === 'read_page' || tool === 'find')) {
        const { outline, matches } = result as { outline?: string[]; matches?: string[] }
        this.learn(tabId, after, outline ?? matches ?? [], tool === 'find' || Number(args['offset']) > 0)
      }
      // A link that did not open is named by where it goes, not by the page the tab stays on.
      const url = tool === 'new_tab' || (tool === 'navigate' && error) ? String(args['url']) : (after ?? before)
      // The output of adb can repeat the text.
      if (error && approval && tool === 'device_type') error = 'The device did not take the text.'
      this.add({
        at,
        client: session.client,
        session: session.id,
        tool,
        args: Object.fromEntries(Object.entries(args).map(([key, value]) => [key, safeArg(key, value)])),
        ...(target ? { target } : {}),
        ...(url === undefined ? {} : { url: cleanUrl(url) }),
        ms: Date.now() - at,
        ...(approval ? { approval } : {}),
        ...(error ? { error: safe(error, 200) } : {}),
        ...(error || result === undefined ? {} : { bytes: Buffer.byteLength(JSON.stringify(result)) })
      })
    }
  }

  add(entry: ActivityEntry): void {
    this.entries.push(entry)
    // Reads and cheap failing calls must never push out an allowed action, so the new one may be the one to go.
    if (this.entries.length > KEPT) {
      let drop = this.entries.findIndex((e) => !e.approval && !e.error)
      if (drop < 0) drop = this.entries.findIndex((e) => !e.approval)
      this.entries.splice(Math.max(0, drop), 1)
    }
    this.total++
    this.onChange()
  }

  /** Newest first. */
  list(count = this.entries.length): ActivityEntry[] {
    return this.entries.slice(-count).reverse()
  }

  /** A find or a later page adds to what is known of the same page. A read from the start replaces it. */
  private learn(tabId: string, url: string, lines: string[], add: boolean): void {
    const old = this.names.get(tabId)
    const byRef = add && old?.url === url ? old.byRef : new Map<number, string>()
    for (const line of lines) {
      // Stops at the tab, so a value is never kept.
      const [, ref, name] = /^(\d+) (?:hidden )?\S+ ([^\t]*)/.exec(line) ?? []
      if (name) byRef.set(Number(ref), safe(name, 60))
    }
    this.names.set(tabId, { url, byRef })
  }
}
