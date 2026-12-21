import { extname, isAbsolute, join } from 'node:path'
import type { DownloadToast } from '../shared/types'

/** A server picks the file name, so it is cut down to one plain path segment. */
export function safeFileName(raw: string): string {
  // The cut comes before the leading dots go, because it can bring a dot to the front.
  const cleaned = raw
    .replace(/[\p{Cc}/\\:]/gu, '_')
    .trim()
    .slice(-200)
    .replace(/^[.\s]+/, '')
  return cleaned || 'download'
}

/** SNOWY_DOWNLOADS_DIR moves the downloads folder, for scripted runs. Only an absolute path counts. */
export const downloadsRoot = (override: string | undefined, fallback: string): string =>
  override && isAbsolute(override) ? override : fallback

/** An agent saves under Downloads/snowy/<client>. The user's own tabs save in Downloads itself. */
export const downloadFolder = (downloads: string, owner: string | null): string =>
  owner === null ? downloads : join(downloads, 'snowy', owner)

/** The first free path for `name` in `dir`: `a.pdf`, then `a (1).pdf`, `a (2).pdf`. Never an existing file. */
export function uniquePath(dir: string, name: string, taken: (path: string) => boolean): string {
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  let path = join(dir, name)
  for (let n = 1; taken(path); n++) path = join(dir, `${stem} (${n})${ext}`)
  return path
}

/** The line that records where a saved image or video came from. */
export const sidecarPath = (file: string): string => `${file}.source.txt`

/**
 * The right-click menu for media. Only http and https media can be saved: a blob or data
 * address has no source worth keeping. The list is empty when there is nothing to offer.
 */
export function mediaMenuTemplate(
  mediaType: string,
  srcURL: string,
  save: (url: string) => void
): { label: string; click: () => void }[] {
  const label = mediaType === 'image' ? 'Save image' : mediaType === 'video' ? 'Save video' : null
  if (!label) return []
  try {
    const { protocol } = new URL(srcURL)
    return protocol === 'http:' || protocol === 'https:' ? [{ label, click: () => save(srcURL) }] : []
  } catch {
    return []
  }
}

/** What one agent has downloaded: the newest finished file, and how many are still running. */
export class AgentDownloads {
  private newest = new Map<string, string>()
  private running = new Map<string, number>()

  start(client: string): void {
    this.running.set(client, (this.running.get(client) ?? 0) + 1)
  }

  /** `path` is the saved file, or null when the download failed. */
  finish(client: string, path: string | null): void {
    this.running.set(client, Math.max(0, (this.running.get(client) ?? 0) - 1))
    if (path) this.newest.set(client, path)
  }

  last(client: string): { path: string | null; pending: number } {
    return { path: this.newest.get(client) ?? null, pending: this.running.get(client) ?? 0 }
  }
}

/** The one toast the window shows. A newer download replaces the older toast. */
export class ToastSlot {
  private seq = 0
  private shown: DownloadToast | null = null

  show(note: Omit<DownloadToast, 'id'>): DownloadToast {
    this.shown = { ...note, id: ++this.seq }
    return this.shown
  }

  /** Dismisses only the toast with this id, so a late timer never hides a newer toast. */
  dismiss(id: number): boolean {
    if (this.shown?.id !== id) return false
    this.shown = null
    return true
  }

  current(): DownloadToast | null {
    return this.shown
  }
}
