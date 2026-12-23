import type { WebContents } from 'electron'
import type { FindState } from '../shared/types'

type Open = { wc: WebContents; tabId: string; text: string; request: number | null; at: number; of: number | null }

/** Find in page, for the tab in front. Its bar takes the place of the address field. */
export class Finder {
  private open: Open | null = null
  private opened = 0

  constructor(private onChange: () => void) {}

  tabId = (): string | null => this.open?.tabId ?? null

  state = (): FindState | null => this.open && { at: this.open.at, of: this.open.of, opened: this.opened }

  /** Again on an open bar selects its text, so the user can type over it. */
  start(wc: WebContents, tabId: string): void {
    if (this.open?.wc !== wc) this.open = { wc, tabId, text: '', request: null, at: 0, of: null }
    this.opened++
    this.onChange()
  }

  search(text: string): void {
    if (!this.open || text === this.open.text) return
    Object.assign(this.open, { text, request: null })
    if (text) return this.step(true)
    this.open.wc.stopFindInPage('clearSelection')
    this.reset(this.open.wc)
  }

  step(forward: boolean): void {
    const open = this.open
    if (!open?.text) return
    // `findNext` true starts a new search, and false goes on with the last one.
    open.request = open.wc.findInPage(open.text, { forward, findNext: open.request === null })
  }

  found(wc: WebContents, result: { requestId: number; activeMatchOrdinal: number; matches: number; finalUpdate: boolean }): void {
    // A result of an older text can still arrive.
    if (this.open?.wc !== wc || result.requestId !== this.open.request || !result.finalUpdate) return
    Object.assign(this.open, { at: result.activeMatchOrdinal, of: result.matches })
    this.onChange()
  }

  /** The count belongs to a page that is gone or to no text. The bar stays, and the next step searches again. */
  reset(wc: WebContents): void {
    if (this.open?.wc !== wc) return
    Object.assign(this.open, { request: null, at: 0, of: null })
    this.onChange()
  }

  /** The match stays selected in the page, so the user can copy it or press Enter on a link. */
  end(): void {
    const wc = this.open?.wc
    if (!wc) return
    this.open = null
    if (!wc.isDestroyed()) wc.stopFindInPage('keepSelection')
    this.onChange()
  }
}
