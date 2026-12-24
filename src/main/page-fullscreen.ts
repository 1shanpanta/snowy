import type { BrowserWindow, WebContents } from 'electron'

/** Blink refuses the exit until the page is in full screen, so a page not there yet leaves at its next change. */
const EXIT = `new Promise((done) => {
  const exit = () => document.exitFullscreen().then(done, done)
  if (document.fullscreenElement) exit()
  else document.addEventListener('fullscreenchange', exit, { capture: true, once: true })
})`

/** A page that never answers must not keep the window in full screen. */
const ANSWER_MS = 1000

/** Takes a page out of full screen. mainFrame runs at once, and wc.executeJavaScript waits for a page that still loads. */
export function exitPage(wc: WebContents): Promise<unknown> {
  if (wc.isDestroyed()) return Promise.resolve()
  return wc.mainFrame.executeJavaScript(EXIT).catch(() => undefined)
}

type Held = { wc: WebContents; windowWas: boolean }

/**
 * The page in HTML full screen. snowy moves the window itself, because Electron is told not to
 * (see pagePreferences). So it knows how the window was before, and can put it back.
 */
export class PageFullScreen {
  private held: Held | null = null
  /** A page that was asked to leave. The window follows once it has. */
  private asked: (Held & { timer: NodeJS.Timeout }) | null = null

  constructor(private window: () => BrowserWindow) {}

  holds = (wc: WebContents | undefined): boolean => wc !== undefined && this.held?.wc === wc

  enter(wc: WebContents): void {
    const win = this.window()
    // With a window that still has to follow, the state from before is the one of that page.
    const windowWas = this.asked?.windowWas ?? win.isFullScreen()
    clearTimeout(this.asked?.timer)
    this.asked = null
    this.held = { wc, windowWas }
    if (!windowWas) win.setFullScreen(true)
  }

  /** The page left: Esc, its own button, a navigation or snowy's script. False when it was not held. */
  left(wc: WebContents): boolean {
    if (this.asked?.wc === wc) this.follow(this.asked)
    if (!this.held || this.held.wc !== wc) return false
    const { windowWas } = this.held
    this.held = null
    this.putBack(windowWas)
    return true
  }

  /**
   * Takes the page out of full screen, for when snowy covers it or the window leaves full screen. The window
   * moves last: while it moves, Electron can still report the page as full screen.
   */
  leave(): void {
    if (!this.held) return
    const asked = { ...this.held, timer: setTimeout(() => this.follow(asked), ANSWER_MS) }
    this.held = null
    this.asked = asked
    void exitPage(asked.wc).then(() => this.follow(asked))
  }

  /** Full screen holds only while its page is the one the user sees. */
  keepOnly(front: WebContents | undefined): void {
    if (this.held && this.held.wc !== front) this.leave()
  }

  private follow(asked: Held & { timer: NodeJS.Timeout }): void {
    if (this.asked !== asked) return
    clearTimeout(asked.timer)
    this.asked = null
    this.putBack(asked.windowWas)
  }

  private putBack(windowWas: boolean): void {
    const win = this.window()
    if (!windowWas && !win.isDestroyed()) win.setFullScreen(false)
  }
}
