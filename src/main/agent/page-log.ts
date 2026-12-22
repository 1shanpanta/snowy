import type { Session, WebContents } from 'electron'
import { clip } from '../../shared/clip'
import { localPort } from '../../shared/local'

const KEPT = 200
const RETURNED = 50

type ConsoleEntry = { level: string; text: string; source?: string; times?: number }
type NetworkEntry = { method: string; type: string; status?: number; error?: string; url: string }
/** `clients` are those that could use the page when the entry came. Only they may read it. */
type Logged<T> = { entry: T; clients: string[] }
type Page = { clients(): string[]; console: Logged<ConsoleEntry>[]; network: Logged<NetworkEntry>[] }

export type LogKind = 'console' | 'network'
export type LogResult = { entries: (ConsoleEntry | NetworkEntry)[]; more: number }

/** A query can hold a token, so only a page on this machine keeps it. */
function address(url: string): string {
  if (!URL.canParse(url)) return ''
  const parsed = new URL(url)
  parsed.hash = ''
  parsed.username = ''
  parsed.password = ''
  // localPort knows only http and https.
  if (localPort(url.replace(/^ws/, 'http')) === null) parsed.search = ''
  return clip(parsed.href, 300, '...')
}

const failed = (entry: ConsoleEntry | NetworkEntry): boolean =>
  'level' in entry ? entry.level === 'error' : entry.error !== undefined || (entry.status ?? 0) >= 400

const wanted = (entry: ConsoleEntry | NetworkEntry): boolean =>
  failed(entry) || ('level' in entry && (entry.level === 'warning' || entry.level === 'navigation'))

/** Errors go last, so a noisy page does not push out the failure. */
function add<T extends ConsoleEntry | NetworkEntry>(log: Logged<T>[], entry: T, clients: string[]): void {
  if (log.length >= KEPT) log.splice(Math.max(0, log.findIndex((logged) => !failed(logged.entry))), 1)
  log.push({ entry, clients })
}

/** The console messages and requests of each page view, kept in memory while the view lives. */
export class PageLogs {
  private hooked = new WeakSet<Session>()
  private pages = new Map<number, Page>()

  /** Call for every page view. `clients` gives the agents that can use the page now. */
  watch(wc: WebContents, clients: () => string[]): void {
    // Read now, because a destroyed page may not give it.
    const id = wc.id
    const page: Page = { clients, console: [], network: [] }
    this.pages.set(id, page)
    wc.on('console-message', ({ level, message, sourceId, lineNumber }) => {
      const source = address(sourceId)
      this.message(page, { level, text: clip(message, 500, '...'), ...(source ? { source: `${source}:${lineNumber}` } : {}) })
    })
    wc.on('did-navigate', (_e, url) => this.message(page, { level: 'navigation', text: address(url) }))
    wc.once('destroyed', () => this.pages.delete(id))
    if (this.hooked.has(wc.session)) return
    this.hooked.add(wc.session)
    wc.session.webRequest.onCompleted((details) => this.request(details, { status: details.statusCode }))
    wc.session.webRequest.onErrorOccurred((details) => this.request(details, { error: details.error }))
  }

  read(wc: WebContents, client: string, kind: LogKind, errorsOnly: boolean): LogResult {
    const log: Logged<ConsoleEntry | NetworkEntry>[] = this.pages.get(wc.id)?.[kind] ?? []
    const entries = log
      .filter((logged) => logged.clients.includes(client))
      .map((logged) => logged.entry)
      .filter((entry) => !errorsOnly || wanted(entry))
    return { entries: entries.slice(-RETURNED), more: Math.max(0, entries.length - RETURNED) }
  }

  private message(page: Page, entry: ConsoleEntry): void {
    const clients = page.clients()
    if (clients.length === 0) return
    const last = page.console.at(-1)
    const same =
      last &&
      last.entry.level === entry.level &&
      last.entry.text === entry.text &&
      last.entry.source === entry.source &&
      last.clients.join() === clients.join()
    // A new object, so a result that was sent before does not change.
    if (same) last.entry = { ...last.entry, times: (last.entry.times ?? 1) + 1 }
    else add(page.console, entry, clients)
  }

  private request(
    details: { webContentsId?: number; method: string; resourceType: string; url: string },
    outcome: { status: number } | { error: string }
  ): void {
    const page = details.webContentsId === undefined ? undefined : this.pages.get(details.webContentsId)
    const clients = page?.clients() ?? []
    if (!page || clients.length === 0) return
    const { method, resourceType: type, url } = details
    add(page.network, { method, type, ...outcome, url: address(url) }, clients)
  }
}
