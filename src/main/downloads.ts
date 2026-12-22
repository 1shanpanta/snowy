import { Menu, type BrowserWindow, type DownloadItem, type Session, type WebContents } from 'electron'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { DownloadToast } from '../shared/types'
import {
  AgentDownloads,
  downloadFolder,
  mediaMenuTemplate,
  safeFileName,
  sidecarPath,
  uniquePath
} from './downloads-plan'

const TOAST_MS = 6000

export type DownloadDeps = {
  downloadsDir(): string
  /** The agent that owns the tab showing this page, or null for a tab the user opened. */
  ownerOf(wc: WebContents): string | null
  window(): BrowserWindow
  /** The toast changed, so the window needs new state. */
  onChange(): void
}

/**
 * Saves every download of every space without a dialog. An agent's tabs save under
 * Downloads/snowy/<agent>, the user's tabs in Downloads. A saved image or video also gets a
 * `.source.txt` file with its address. Only the user's right-click starts a media save.
 */
export class Downloads {
  private hooked = new WeakSet<Session>()
  private agents = new AgentDownloads()
  /** The one toast the window shows. A newer download replaces the older toast. */
  private shown: DownloadToast | null = null
  private seq = 0
  /** Paths picked but not yet on disk, in lower case: the macOS file system does not tell case apart. */
  private reserved = new Set<string>()
  /** How many saves the user asked for from the menu, per address, that have not started to download. */
  private media = new Map<string, number>()
  private timer: NodeJS.Timeout | undefined

  constructor(private deps: DownloadDeps) {}

  /** Call for every page view. A session is hooked once, however many views share it. */
  watch(wc: WebContents): void {
    if (!this.hooked.has(wc.session)) {
      this.hooked.add(wc.session)
      wc.session.on('will-download', (_e, item, source) => this.begin(item, source))
    }
    wc.on('context-menu', (_e, params) => {
      const items = mediaMenuTemplate(params.mediaType, params.srcURL, (url) => {
        this.media.set(url, (this.media.get(url) ?? 0) + 1)
        wc.downloadURL(url)
      })
      if (items.length > 0) Menu.buildFromTemplate(items).popup({ window: this.deps.window() })
    })
  }

  toast(): DownloadToast | null {
    return this.shown
  }

  /** Dismisses only the toast with this id, so a late timer never hides a newer toast. */
  dismiss(id: number): void {
    if (this.shown?.id !== id) return
    this.shown = null
    this.deps.onChange()
  }

  /** A tab recording ended, so the window shows the same toast as a finished download. `path` is null on failure. */
  announceRecording(path: string | null): void {
    this.notify({ name: path ? basename(path) : '', path: path ?? '', ok: path !== null, by: null, recording: true })
  }

  /** The agent's newest finished file. A file the user deleted is not reported. */
  last(client: string): { path: string | null; pending: number } {
    const { path, pending } = this.agents.last(client)
    return { path: path && existsSync(path) ? path : null, pending }
  }

  private begin(item: DownloadItem, source: WebContents): void {
    const url = item.getURLChain()[0] ?? item.getURL()
    const saves = this.media.get(url) ?? 0
    const isMedia = saves > 0
    if (saves > 1) this.media.set(url, saves - 1)
    else this.media.delete(url)
    const owner = isMedia ? null : this.deps.ownerOf(source)
    const dir = downloadFolder(this.deps.downloadsDir(), owner)
    let path: string
    try {
      mkdirSync(dir, { recursive: true })
      const taken = (p: string) => this.reserved.has(p.toLowerCase()) || existsSync(p) || (isMedia && existsSync(sidecarPath(p)))
      path = uniquePath(dir, safeFileName(item.getFilename()), taken)
    } catch (error) {
      // No save path would open a Save As dialog, which takes focus.
      console.error('download folder failed', error)
      item.cancel()
      return
    }
    this.reserved.add(path.toLowerCase())
    item.setSavePath(path)
    if (owner) this.agents.start(owner)
    item.once('done', (_e, state) => {
      this.reserved.delete(path.toLowerCase())
      const ok = state === 'completed'
      if (owner) this.agents.finish(owner, ok ? path : null)
      if (ok && isMedia) this.writeSource(path, url)
      if (state !== 'cancelled') this.notify({ name: basename(path), path, ok, by: owner })
    })
  }

  private writeSource(file: string, url: string): void {
    try {
      writeFileSync(sidecarPath(file), url)
    } catch (error) {
      console.error('source file failed', error)
    }
  }

  private notify(note: Omit<DownloadToast, 'id'>): void {
    const id = ++this.seq
    this.shown = { ...note, id }
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.dismiss(id), TOAST_MS)
    this.deps.onChange()
  }
}
