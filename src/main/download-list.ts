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

/** `picked` is the path the user chose in a save box. */
type Origin = { session: Session; url: string; by: string | null; media: boolean; picked: string | null }

type Retry = Origin & { id: number; cancelled?: true }

type Row = Origin & {
  id: number
  path: string
  /** Null once the download ended. */
  item: DownloadItem | null
  ended: 'done' | 'failed' | 'cancelled'
  received: number
  total: number
  /** The app ended it because it broke off, so it failed and was not cancelled. */
  broke?: true
}

const retriable = (url: string): boolean => /^https?:/i.test(url)

function entryOf({ id, path, by, url, item, ended, received, total }: Row, waiting: boolean): DownloadEntry {
  const row = { id, name: plain(basename(path)), by }
  if (waiting) return { ...row, state: 'running', received: 0, total: 0, canRetry: false, waiting }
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
  private retries: Retry[] = []
  /** Set for 250 ms after a list is sent. */
  private timer: NodeJS.Timeout | undefined
  private stale = false
  private sent = JSON.stringify([])

  constructor(private deps: ListDeps) {}

  add(item: DownloadItem, path: string, origin: Origin): void {
    const row: Row = { ...origin, id: ++this.seq, path, item, ended: 'done', received: 0, total: 0 }
    this.rows.unshift(row)
    this.trim()
    item.on('updated', () => this.changed())
    item.once('done', (_e, state) => {
      row.received = item.getReceivedBytes()
      row.total = item.getTotalBytes()
      row.ended = state === 'completed' ? 'done' : state === 'cancelled' && !row.broke ? 'cancelled' : 'failed'
      row.item = null
      this.trim()
      this.changed()
    })
    this.changed()
  }

  /** Ends a download that broke off and that nothing resumes. */
  fail(item: DownloadItem): void {
    const row = this.rows.find((other) => other.item === item)
    if (row) row.broke = true
    item.cancel()
  }

  /**
   * The retry that this new download answers, which then leaves the list. A retry starts from the
   * session and not from a page, so a download of a page never takes it. A cancelled one keeps its
   * row, and the caller ends the download. Chromium starts a download even when the server refuses,
   * so a retry does not wait for ever.
   */
  claim(session: Session, url: string): Retry | undefined {
    const at = this.retries.findIndex((retry) => retry.session === session && retry.url === url)
    if (at < 0) return undefined
    const [retry] = this.retries.splice(at, 1)
    if (!retry!.cancelled) this.rows = this.rows.filter((row) => row.id !== retry!.id)
    return retry
  }

  entries(): DownloadEntry[] {
    return this.rows.map((row) => this.entry(row))
  }

  unfinished(): number {
    return this.entries().filter(unfinished).length
  }

  /** An action that does not fit the state of the download does nothing. */
  run(id: number, action: DownloadAction): void {
    const row = this.rows.find((other) => other.id === id)
    if (!row) return
    const entry = this.entry(row)
    if (action === 'pause' && entry.state === 'running') row.item?.pause()
    if (action === 'resume' && entry.state === 'paused') row.item?.resume()
    if (action === 'cancel' && unfinished(entry)) this.cancel(row)
    if (action === 'retry' && entry.canRetry) this.retry(row)
    if (action === 'open' && entry.state === 'done') this.open(row)
    if (action === 'reveal' && entry.state === 'done' && this.present(row)) shell.showItemInFolder(row.path)
    if (action === 'remove' && !unfinished(entry)) this.drop(row)
    this.changed()
  }

  clear(): void {
    this.rows.filter((row) => !unfinished(this.entry(row))).forEach((row) => this.drop(row))
    this.changed()
  }

  private entry(row: Row): DownloadEntry {
    return entryOf(row, this.retries.some((retry) => retry.id === row.id && !retry.cancelled))
  }

  private trim(): void {
    while (this.rows.length > LIMIT) {
      const old = this.rows.findLastIndex((row) => !row.item && !unfinished(this.entry(row)))
      if (old < 0) return
      this.rows.splice(old, 1)
    }
  }

  private cancel(row: Row): void {
    if (row.item) return row.item.cancel()
    // A retry that has not started: its download is ended when it arrives.
    this.retries.find((retry) => retry.id === row.id)!.cancelled = true
    row.ended = 'cancelled'
  }

  private retry(row: Row): void {
    if (row.item) return row.item.resume()
    const { id, session, url, by, media, picked } = row
    // An old cancelled one must not take the download that this one starts.
    this.retries = this.retries.filter((retry) => !(retry.cancelled && retry.session === session && retry.url === url))
    this.retries.push({ id, session, url, by, media, picked })
    // This asks with GET, and a download does not say whether a form POST made it.
    session.downloadURL(url)
  }

  /** Nothing is run: a file that a tab cannot show safely is shown in Finder. */
  private open(row: Row): void {
    if (!this.present(row)) return
    if (opensInTab(row.path) && !SCRIPTED.test(row.path)) return this.deps.openTab(row.path)
    shell.showItemInFolder(row.path)
    this.deps.notify(`${this.entry(row).name} was not opened. Shown in Finder`)
  }

  private present(row: Row): boolean {
    if (existsSync(row.path)) return true
    this.deps.notify(`${this.entry(row).name} is not there anymore`)
    return false
  }

  private drop(row: Row): void {
    this.rows = this.rows.filter((other) => other !== row)
    // A broken download that could still go on is ended, so it frees its file.
    row.item?.cancel()
  }

  /** Sends now, or once when the 250 ms after the last list are over. */
  private changed(): void {
    if (this.timer) {
      this.stale = true
      return
    }
    this.send()
    this.timer = setTimeout(() => {
      this.timer = undefined
      if (!this.stale) return
      this.stale = false
      this.changed()
    }, UPDATE_MS)
  }

  private send(): void {
    const list = this.entries()
    const next = JSON.stringify(list)
    if (next === this.sent) return
    this.sent = next
    this.deps.onList(list, progressOf(list) ?? -1)
  }
}
