import { dialog, shell, type BrowserWindow, type WebContents } from 'electron'
import { statSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { clip } from '../shared/clip'
import { opensInTab } from '../shared/filetype'
import type { Tab } from '../shared/types'
import { canLoadAgain, isViewSource, withoutLogin } from '../shared/url'
import type { Downloads } from './downloads'
import { safeFileName } from './downloads-plan'

export type FileActionDeps = {
  win(): BrowserWindow
  /** The tab whose page is on screen and did load. */
  front(): { tab: Tab; wc: WebContents } | undefined
  downloads: Downloads
  downloadsDir(): string
  /** Opens a local file in a tab of the space in front. */
  openTab(path: string): void
  /** Opens the source of a page in a new tab next to it. */
  openSource(tab: Tab, url: string): void
  notify(text: string): void
}

// A document of these types is a web page. Any other is one file, which is saved as it is.
const PAGE_TYPES = new Set(['text/html', 'application/xhtml+xml'])
/** A made-up type for a source tab. */
const SOURCE_TYPE = 'text/x-source'
const EXTENSIONS: Record<string, string> = {
  'application/json': '.json',
  'application/pdf': '.pdf',
  'image/gif': '.gif',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/svg+xml': '.svg',
  'image/webp': '.webp',
  'text/plain': '.txt',
  [SOURCE_TYPE]: '.html'
}
// A character can take 3 bytes, and macOS allows 255 for a name and the folder that is saved next to it.
const MAX_STEM = 80
// Chromium keeps the isolated world 999 for preload scripts.
const WORLD = 1001

/** A name for the save box. The title and the address come from the page. */
function fileName(type: string, title: string, url: string): string {
  if (PAGE_TYPES.has(type)) return `${safeFileName(clip(title, MAX_STEM))}.html`
  let last = basename(new URL(url).pathname)
  try {
    last = decodeURIComponent(last)
  } catch {
    // A stray % stays as it is.
  }
  const ext = extname(last) || (EXTENSIONS[type] ?? '')
  // The front page of a site has no name in its path, and an ending alone would lose its dot.
  return safeFileName((clip(basename(last, extname(last)), MAX_STEM) || 'download') + ext)
}

/** Changes when the file is written again. Null without a file. */
function stamp(path: string): string | null {
  const stats = statSync(path, { throwIfNoEntry: false })
  return stats ? `${stats.ino} ${stats.mtimeMs}` : null
}

/** Open File, Save Page As and View Source. The last two need a page on screen. */
export class FileActions {
  constructor(private deps: FileActionDeps) {}

  /** A tab stays blank for a zip or a document. Finder shows the file and runs nothing. */
  openPath(path: string): void {
    if (opensInTab(path)) return this.deps.openTab(path)
    shell.showItemInFolder(path)
    this.deps.notify(`${basename(path)} cannot open in a tab. Shown in Finder`)
  }

  async openFiles(): Promise<void> {
    const picked = await dialog.showOpenDialog(this.deps.win(), { properties: ['openFile', 'multiSelections'] })
    if (!picked.canceled) picked.filePaths.forEach((path) => this.openPath(path))
  }

  async savePageAs(): Promise<void> {
    const front = this.deps.front()
    if (!front) return
    const { tab, wc } = front
    const shown = wc.getURL()
    // The source of a page is saved as the file the server sends.
    const url = shown.replace(/^view-source:/, '').split('#')[0]!
    try {
      const type = isViewSource(shown)
        ? SOURCE_TYPE
        : String(await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: 'document.contentType' }]))
      const { canceled, filePath } = await dialog.showSaveDialog(this.deps.win(), {
        defaultPath: join(this.deps.downloadsDir(), fileName(type, tab.title, url))
      })
      if (canceled || !filePath) return
      // The box can stay open long enough for the tab to move on, and its name belongs to the old page.
      if (wc.isDestroyed() || wc.getURL() !== shown) return this.deps.notify('The page changed, so nothing was saved')
      if (!PAGE_TYPES.has(type)) return this.deps.downloads.saveTo(wc, url, filePath)
      // Chromium resolves also when it could not write the file, and an older file can be there.
      // A temporary name is no way out: the page refers to its _files folder by name.
      const before = stamp(filePath)
      await wc.savePage(filePath, 'HTMLComplete')
      const after = stamp(filePath)
      this.deps.downloads.announcePage(filePath, after !== null && after !== before)
    } catch (error) {
      console.error('snowy: save page', error)
      this.deps.notify('Could not save the page')
    }
  }

  viewSource(): void {
    const front = this.deps.front()
    const url = front?.wc.getURL()
    // A blank or blob page cannot load again, and a source tab has no source of its own.
    // The session keeps the sign-in, so the source loads without a name and password in its address.
    if (front && url && canLoadAgain(url)) this.deps.openSource(front.tab, `view-source:${withoutLogin(url)}`)
  }
}
