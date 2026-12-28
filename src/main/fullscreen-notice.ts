import type { BrowserWindow } from 'electron'
import type { Palette } from '../shared/look'
import { statusWindow } from './link-status'

const SHOWN_MS = 4000
const WIDTH = 520
const HEIGHT = 40
const TOP = 24

type Deps = { window: () => BrowserWindow; colors: () => Palette }

/** Says which site fills the screen and how to leave, so a page cannot pass as snowy or as macOS. */
export class FullScreenNotice {
  private win: BrowserWindow | null = null
  /** The site to name. Null when the notice was shown, or no page fills the screen. */
  private due: string | null = null
  private hiding: NodeJS.Timeout | undefined

  constructor(private deps: Deps) {}

  start(host: string): void {
    // The end of a long name says whose site it is.
    this.due = host.length > 40 ? `…${host.slice(-39)}` : host || 'This page'
    this.show()
  }

  /** Waits for the window to be in full screen and in front. A child window that shows brings its parent to the front. */
  show(): void {
    const parent = this.deps.window()
    if (this.due === null || !parent.isFullScreen() || !parent.isFocused()) return
    const data = { site: this.due, rest: ' is full screen. Hold Esc to leave.', right: false, notice: true, colors: this.deps.colors() }
    this.due = null
    const send = () => win.webContents.send('link-status', data)
    const win = (this.win ??= statusWindow(parent))
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send)
    else send()
    win.showInactive()
    const { x, y, width } = parent.getContentBounds()
    const own = Math.min(WIDTH, width)
    win.setBounds({ x: x + Math.round((width - own) / 2), y: y + TOP, width: own, height: HEIGHT })
    clearTimeout(this.hiding)
    this.hiding = setTimeout(() => this.clear(), SHOWN_MS)
  }

  clear(): void {
    this.due = null
    clearTimeout(this.hiding)
    if (this.win && !this.win.isDestroyed() && this.win.isVisible()) this.win.hide()
  }
}
