import { Menu, type BrowserWindow, type DownloadItem, type Session, type WebContents } from 'electron'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { DownloadToast } from '../shared/types'
import { withoutLogin } from '../shared/url'
import {
  AgentDownloads,
  downloadFolder,
  mediaMenuTemplate,
  safeFileName,
  sidecarPath,
  uniquePath
} from './downloads-plan'
import { DownloadList, type ListDeps } from './download-list'

const TOAST_MS = 6000

export type DownloadDeps = ListDeps & {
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
  /**
   * Addresses the user saved from each page's menu that have not started to download. A save can fail
   * with no event, so it is tied to its page and never claims another page's download.
   */
  private media = new WeakMap<WebContents, string[]>()
  /** The same for Save Page As, where the user also picked the path. */
  private chosen = new WeakMap<WebContents, { url: string; path: string }[]>()
  private timer: NodeJS.Timeout | undefined
  readonly list: DownloadList

  constructor(private deps: DownloadDeps) {
    this.list = new DownloadList(deps)
  }

  /** Call for every page view. A session is hooked once, however many views share it. */
  watch(wc: WebContents): void {
    if (!this.hooked.has(wc.session)) {
      this.hooked.add(wc.session)
      const { session } = wc
      session.on('will-download', (_e, item, source) => this.begin(item, source, session))
    }
    wc.on('did-navigate', () => this.forget(wc))
    wc.on('context-menu', (_e, params) => {
      const items = mediaMenuTemplate(params.mediaType, params.srcURL, (url) => {
        this.media.set(wc, [...(this.media.get(wc) ?? []), url])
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

  /** Downloads an address to the path the user picked in a save box. */
  saveTo(wc: WebContents, url: string, path: string): void {
    this.forget(wc, url)
    this.chosen.set(wc, [...(this.chosen.get(wc) ?? []), { url, path }])
    // No other download may take the name, also while the server has not answered.
    this.reserved.add(path.toLowerCase())
    wc.downloadURL(url)
  }

  /** Save Page As ended. */
  announcePage(path: string, ok: boolean): void {
    this.notify({ name: basename(path), path, ok, by: null, page: true })
  }

  /** The agent's newest finished file. A file the user deleted is not reported. */
  last(client: string): { path: string | null; pending: number } {
    const { path, pending } = this.agents.last(client)
    return { path: path && existsSync(path) ? path : null, pending }
  }

  /** A screenshot the agent asked to keep, in its download folder. It never replaces a file. */
  save(client: string, name: string, data: Buffer): string {
    const dir = downloadFolder(this.deps.downloadsDir(), client)
    mkdirSync(dir, { recursive: true })
    const path = uniquePath(dir, `${name}.jpg`, (p) => this.reserved.has(p.toLowerCase()) || existsSync(p))
    writeFileSync(path, data, { flag: 'wx', mode: 0o600 })
    return path
  }

  /**
   * Drops the saves of this page, or of one address, that have not started. One that failed with no
   * event would else claim a later download of its address and replace the file.
   */
  private forget(wc: WebContents, url?: string): void {
    const saves = this.chosen.get(wc) ?? []
    const stale = (save: { url: string }) => url === undefined || save.url === url
    for (const { path } of saves.filter(stale)) this.reserved.delete(path.toLowerCase())
    this.chosen.set(wc, saves.filter((save) => !stale(save)))
  }

  private begin(item: DownloadItem, source: WebContents | null, session: Session): void {
    const url = item.getURLChain()[0] ?? item.getURL()
    // A retry from the list has no page. It keeps who asked first, and the path picked for it.
    const again = source ? undefined : this.list.claim(session, url)
    if (again?.cancelled) return item.cancel()
    const picked = source ? this.chosen.get(source) : undefined
    const found = picked?.findIndex((save) => save.url === url) ?? -1
    const chosen = again ? again.picked : found >= 0 ? picked!.splice(found, 1)[0]!.path : null
    const asked = source && chosen === null ? this.media.get(source) : undefined
    const at = asked?.indexOf(url) ?? -1
    if (at >= 0) asked?.splice(at, 1)
    const isMedia = again ? again.media : at >= 0
    const owner = again ? again.by : chosen !== null || isMedia || !source ? null : this.deps.ownerOf(source)
    let path = chosen
    if (path === null) {
      const dir = downloadFolder(this.deps.downloadsDir(), owner)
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
    }
    this.reserved.add(path.toLowerCase())
    item.setSavePath(path)
    if (owner) this.agents.start(owner)
    // A download that broke off and can resume sends no `done`, so it counts as ended until it goes on.
    let broken = false
    let told = false
    item.on('updated', (_e, state) => {
      const now = state === 'interrupted' && item.canResume()
      if (now === broken) return
      broken = now
      if (!now) {
        if (owner) this.agents.start(owner)
        return
      }
      // Nothing resumes a save to a picked path, so it ends as failed. Chromium reports a failed check
      // for a cancel inside this event.
      if (chosen !== null) return void setImmediate(() => this.list.fail(item))
      if (owner) this.agents.finish(owner, null)
      if (!told) this.notify({ name: basename(path), path, ok: false, by: owner })
      told = true
    })
    item.once('done', (_e, state) => {
      this.reserved.delete(path.toLowerCase())
      const ok = state === 'completed'
      if (owner) {
        if (broken) this.agents.start(owner)
        this.agents.finish(owner, ok ? path : null)
      }
      if (ok && isMedia) this.writeSource(path, url)
      // A cancel by the user gets no notice. The one that ends a save that broke off does.
      if ((state !== 'cancelled' || (chosen !== null && broken)) && (ok || !told)) {
        this.notify({ name: basename(path), path, ok, by: owner, ...(chosen !== null && { page: true }) })
      }
    })
    this.list.add(item, path, { session, url, by: owner, media: isMedia, picked: chosen })
  }

  private writeSource(file: string, url: string): void {
    try {
      writeFileSync(sidecarPath(file), withoutLogin(url))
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
