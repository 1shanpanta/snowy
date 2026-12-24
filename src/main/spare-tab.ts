import type { WebContents, WebContentsView } from 'electron'
import { NEW_TAB_URL, SEARCH } from '../shared/url'

/** The page the user just opened loads first. */
const WAIT_MS = 1500
/** A page older than this can hold an old sign-in or an old version of the site. */
const MAX_AGE_MS = 30 * 60_000

type Held = { view: WebContentsView; profileId: string; at: number; favicon: string | null; release: () => void }

export type SpareDeps = {
  /** Makes the view of a user's tab in a space, not yet in the window. */
  create(profileId: string): WebContentsView
  /** The space in front, or null when no spare is wanted. */
  space(): string | null
}

/**
 * One start page, loaded before the user asks for a new tab. It is no tab: no list and no agent sees it.
 * It joins the window only when a tab takes it, so its load cannot take the keyboard.
 */
export class SpareTab {
  private held: Held | null = null
  private timer: NodeJS.Timeout | undefined

  constructor(private readonly deps: SpareDeps) {}

  /** Loads a spare after a quiet moment, unless a good one waits. */
  schedule(): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.prepare(), WAIT_MS)
  }

  holds(wc: WebContents): boolean {
    return this.held?.view.webContents === wc
  }

  /** Gives the spare to a new tab of the space. */
  take(profileId: string): { view: WebContentsView; favicon: string | null } | null {
    this.dropOld()
    if (this.held?.profileId !== profileId) return null
    const { view, favicon, release } = this.held
    release()
    this.held = null
    return { view, favicon }
  }

  /** A tab of the space opened a page. On the site of the start page it can be a sign-in or a sign-out. */
  visited(profileId: string, url: string): void {
    if (this.held?.profileId !== profileId || url.startsWith(SEARCH)) return
    if (!URL.canParse(url) || new URL(url).host !== new URL(NEW_TAB_URL).host) return
    this.drop()
    this.schedule()
  }

  dropOld(): void {
    if (this.held && Date.now() - this.held.at > MAX_AGE_MS) this.drop()
  }

  /** With a space, drops only the spare of that space. */
  drop(profileId?: string): void {
    if (!this.held || (profileId !== undefined && this.held.profileId !== profileId)) return
    const { view, release } = this.held
    release()
    this.held = null
    view.webContents?.close()
  }

  stop(): void {
    clearTimeout(this.timer)
    this.drop()
  }

  private prepare(): void {
    const profileId = this.deps.space()
    this.dropOld()
    if (profileId === null || this.held?.profileId === profileId) return
    this.drop()
    const view = this.deps.create(profileId)
    const wc = view.webContents
    wc.setAudioMuted(true)
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    const failed = (_e: unknown, _code: number, _name: string, _url: string, isMainFrame: boolean) => {
      if (isMainFrame) this.drop()
    }
    const navigated = (_e: unknown, _url: string, status: number) => {
      if (status >= 400) this.drop()
    }
    const icons = (_e: unknown, urls: string[]) => {
      held.favicon = urls[0] ?? null
    }
    const gone = () => this.drop()
    wc.on('did-fail-load', failed)
    wc.on('did-navigate', navigated)
    wc.on('page-favicon-updated', icons)
    wc.on('render-process-gone', gone)
    wc.on('destroyed', gone)
    const release = () => {
      wc.off('did-fail-load', failed)
      wc.off('did-navigate', navigated)
      wc.off('page-favicon-updated', icons)
      wc.off('render-process-gone', gone)
      wc.off('destroyed', gone)
    }
    const held: Held = { view, profileId, at: Date.now(), favicon: null, release }
    this.held = held
    void wc.loadURL(NEW_TAB_URL).catch(() => undefined)
  }
}
