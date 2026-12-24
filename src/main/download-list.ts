import { shell, type DownloadItem, type Session } from 'electron'
import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { progressOf, type DownloadAction, type DownloadEntry } from '../shared/downloads'
import { opensInTab } from '../shared/filetype'
import { plain } from './plain'

/** About 4 updates a second while bytes arrive. */
const UPDATE_MS = 250
const LIMIT = 100
/** These run scripts, and a script in a local file can read other local files. */
const SCRIPTED = /\.(html?|svg|xml)$/i

export type ListDeps = {
  /** Shows a file in a new tab. */
  openTab(path: string): void
  notify(text: string): void
  /** The list changed. `progress` is for the Dock, and -1 takes the bar away. */
  onList(list: DownloadEntry[], progress: number): void
}

type Origin = { session: Session; url: string; by: string | null; media: boolean }

type Row = Origin & {
  id: number
  path: string
  /** Null once the download ended. */
  item: DownloadItem | null
  ended: 'done' | 'failed' | 'cancelled'
  received: number
  total: number
}

const retriable = (url: string): boolean => /^https?:/i.test(url)

function entryOf({ id, path, by, url, item, ended, received, total }: Row): DownloadEntry {
  const row = { id, name: plain(basename(path)), by }
  if (!item) return { ...row, state: ended, received, total, canRetry: ended === 'failed' && retriable(url) }
  // Chromium keeps a download that broke off and can go on from where it was.
  const state = item.getState() === 'interrupted' ? 'failed' : item.isPaused() ? 'paused' : 'running'
  return {
    ...row,
    state,
    received: item.getReceivedBytes(),
    total: item.getTotalBytes(),
    canRetry: state === 'failed' && item.canResume()
  }
}

const unfinished = ({ state }: DownloadEntry): boolean => state === 'running' || state === 'paused'

/** The downloads of this run of snowy, newest first. It stays in memory. */
export class DownloadList {
  private rows: Row[] = []
  private seq = 0
  /** Retries that were asked for and have not started. */
  private retries: (Origin & { id: number })[] = []
  private timer: NodeJS.Timeout | undefined
  private sent = JSON.stringify([])

  constructor(private deps: ListDeps) {}

  add(item: DownloadItem, path: string, origin: Origin): void {
    const row: Row = { ...origin, id: ++this.seq, path, item, ended: 'done', received: 0, total: 0 }
    this.rows.unshift(row)
    const old = this.rows.findLastIndex((other) => !other.item)
    if (this.rows.length > LIMIT && old >= 0) this.rows.splice(old, 1)
    item.on('updated', () => (this.timer ??= setTimeout(() => this.send(), UPDATE_MS)))
    item.once('done', (_e, state) => {
      row.received = item.getReceivedBytes()
      row.total = item.getTotalBytes()
      row.ended = state === 'completed' ? 'done' : state === 'cancelled' ? 'cancelled' : 'failed'
      row.item = null
      this.send()
    })
    this.send()
  }

  /**
   * The retry that this new download answers, which then leaves the list. A retry starts from the
   * session and not from a page, so a download of a page never takes it.
   */
  claim(session: Session, url: string): Origin | undefined {
    const at = this.retries.findIndex((retry) => retry.session === session && retry.url === url)
    if (at < 0) return undefined
    const [retry] = this.retries.splice(at, 1)
    this.rows = this.rows.filter((row) => row.id !== retry!.id)
    return retry
  }

  entries(): DownloadEntry[] {
    return this.rows.map(entryOf)
  }

  unfinished(): number {
    return this.entries().filter(unfinished).length
  }

  /** An action that does not fit the state of the download does nothing. */
  run(id: number, action: DownloadAction): void {
    const row = this.rows.find((other) => other.id === id)
    if (!row) return
    const entry = entryOf(row)
    if (action === 'pause' && entry.state === 'running') row.item?.pause()
    if (action === 'resume' && entry.state === 'paused') row.item?.resume()
    if (action === 'cancel' && unfinished(entry)) row.item?.cancel()
    if (action === 'retry' && entry.canRetry) this.retry(row)
    if (action === 'open' && entry.state === 'done') this.open(row)
    if (action === 'reveal' && entry.state === 'done' && this.present(row)) shell.showItemInFolder(row.path)
    if (action === 'remove' && !unfinished(entry)) this.drop(row)
    this.send()
  }

  clear(): void {
    this.rows.filter((row) => !unfinished(entryOf(row))).forEach((row) => this.drop(row))
    this.send()
  }

  private retry(row: Row): void {
    if (row.item) return row.item.resume()
    const { id, session, url, by, media } = row
    this.retries.push({ id, session, url, by, media })
    session.downloadURL(url)
  }

  /** Nothing is run: a file that a tab cannot show safely is shown in Finder. */
  private open(row: Row): void {
    if (!this.present(row)) return
    if (opensInTab(row.path) && !SCRIPTED.test(row.path)) return this.deps.openTab(row.path)
    shell.showItemInFolder(row.path)
    this.deps.notify(`${entryOf(row).name} was not opened. Shown in Finder`)
  }

  private present(row: Row): boolean {
    if (existsSync(row.path)) return true
    this.deps.notify(`${entryOf(row).name} is not there anymore`)
    return false
  }

  private drop(row: Row): void {
    this.rows = this.rows.filter((other) => other !== row)
    // A broken download that could still go on is ended, so it frees its file.
    row.item?.cancel()
  }

  private send(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    const list = this.entries()
    const next = JSON.stringify(list)
    if (next === this.sent) return
    this.sent = next
    this.deps.onList(list, progressOf(list) ?? -1)
  }
}
