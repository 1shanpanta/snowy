import type { BrowserWindow, WebContents } from 'electron'

/**
 * The page in HTML full screen. snowy moves the window itself, because Electron is told not to
 * (see pagePreferences). So it knows how the window was before, and can put it back.
 */
export class PageFullScreen {
  private held: { wc: WebContents; windowWas: boolean } | null = null

  constructor(private window: () => BrowserWindow) {}

  holds = (wc: WebContents | undefined): boolean => wc !== undefined && this.held?.wc === wc

  enter(wc: WebContents): void {
    const win = this.window()
    const windowWas = win.isFullScreen()
    this.held = { wc, windowWas }
    if (!windowWas) win.setFullScreen(true)
  }

  /** The page left by itself: Esc, its own button or a navigation. False when it was not held. */
  left(wc: WebContents): boolean {
    if (!this.holds(wc)) return false
    this.restore()
    return true
  }

  /** Takes the page out of full screen, for when snowy covers it or the window leaves full screen. */
  leave(): void {
    const wc = this.held?.wc
    if (!wc) return
    this.restore()
    // mainFrame runs at once. wc.executeJavaScript waits for a page that still loads.
    if (!wc.isDestroyed()) void wc.mainFrame.executeJavaScript('document.exitFullscreen()').catch(() => undefined)
  }

  /** Full screen holds only while its page is the one the user sees. */
  keepOnly(front: WebContents | undefined): void {
    if (this.held && this.held.wc !== front) this.leave()
  }

  private restore(): void {
    const { windowWas } = this.held!
    this.held = null
    const win = this.window()
    if (!windowWas && !win.isDestroyed()) win.setFullScreen(false)
  }
}
