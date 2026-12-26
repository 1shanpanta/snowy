import type { WebContents } from 'electron'

/** How long Wait holds the question back. Chromium itself takes about 16 s to call a page unresponsive. */
const ASK_AGAIN_MS = 30_000

type Frozen = { ask(on: boolean): void; again?: NodeJS.Timeout }

/** The pages that stopped answering, such as one in an endless loop, and the question about each. */
export class FrozenPages {
  private frozen = new WeakMap<WebContents, Frozen>()
  private ending = new WeakSet<WebContents>()

  /** `ask` puts the question up, or takes it away. */
  watch(wc: WebContents, ask: (on: boolean) => void): void {
    wc.on('unresponsive', () => {
      // More input brings the event again, and after Wait the question waits for its time.
      if (this.frozen.has(wc)) return
      this.frozen.set(wc, { ask })
      ask(true)
    })
    wc.on('responsive', () => this.forget(wc)?.ask(false))
  }

  /** Takes the question away, and asks again if the page still does not answer later. */
  wait(wc: WebContents): void {
    const page = this.frozen.get(wc)
    if (!page) return
    page.ask(false)
    clearTimeout(page.again)
    page.again = setTimeout(() => page.ask(true), ASK_AGAIN_MS)
  }

  /**
   * reload() does nothing to a page that does not answer, so its process ends first, and `gone` loads it.
   * False when the page answers, and a plain reload will do.
   */
  end(wc: WebContents): boolean {
    const page = this.forget(wc)
    if (!page) return false
    this.ending.add(wc)
    page.ask(false)
    wc.forcefullyCrashRenderer()
    return true
  }

  /** For the end of the process of a page. True when `end` caused it, and the page loads again. */
  gone(wc: WebContents): boolean {
    this.forget(wc)
    if (!this.ending.delete(wc)) return false
    // A load that starts inside the event leaves the page dead.
    setImmediate(() => {
      if (wc.isDestroyed()) return
      const url = wc.getURL()
      wc.reload()
      // Chromium starts no load for a page that came from a form, so its address loads again.
      if (!wc.isLoading()) void wc.loadURL(url).catch(() => undefined)
    })
    return true
  }

  /** For a tab that moved on: what was known about the page before, and its timer, no longer count. */
  forget(wc: WebContents): Frozen | undefined {
    const page = this.frozen.get(wc)
    clearTimeout(page?.again)
    this.frozen.delete(wc)
    return page
  }
}
