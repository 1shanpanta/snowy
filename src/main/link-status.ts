import { BrowserWindow, screen, type Event, type MouseInputEvent, type Point, type Rectangle, type WebContents } from 'electron'
import { linkParts } from '../shared/link-status'
import type { Palette } from '../shared/look'
import type { LinkStatusData } from '../shared/types'
import { chromePrefs, loadPage } from './window-page'

/** Long enough that a mouse on its way across the page shows nothing. */
const SHOW_MS = 150
/** Long enough to cross the gap to the next link without a flicker. */
const HIDE_MS = 250
const WIDTH = 520
const HEIGHT = 26
/** The box gets out of the way before the pointer is on it. */
const NEAR = 16

type Deps = { window: () => BrowserWindow; area: () => Rectangle; colors: () => Palette }

/** A line of text over the page, in a window that no click or keyboard reaches. */
export function statusWindow(parent: BrowserWindow): BrowserWindow {
  const win = new BrowserWindow({
    parent,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    // The style sheet rounds the box. macOS would round all four corners of the window.
    roundedCorners: false,
    focusable: false,
    resizable: false,
    skipTaskbar: true,
    backgroundColor: '#00000000',
    webPreferences: chromePrefs('link-status')
  })
  win.setIgnoreMouseEvents(true)
  void loadPage(win, 'link-status')
  return win
}

/**
 * The address of the link under the mouse, at the bottom left of the page. A page view lies on top
 * of the window UI, so this is a window of its own that no click or keyboard reaches.
 */
export class LinkStatus {
  private win: BrowserWindow | null = null
  private wc: WebContents | null = null
  private url = ''
  /** The page area when the mouse came to the link. */
  private area: Rectangle | null = null
  private showing: NodeJS.Timeout | undefined
  private hiding: NodeJS.Timeout | undefined
  private shown = false
  private right = false

  constructor(private deps: Deps) {}

  /** `front` is true while this page is the one the user looks at, and it may show its links. */
  watch(wc: WebContents, front: () => boolean): void {
    wc.on('update-target-url', (_e, url) => {
      if (!url) this.leave(wc)
      else if (front()) this.hover(wc, url)
    })
    wc.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument && this.wc === wc) this.clear()
    })
    // A page whose process ended sends no empty address.
    wc.on('render-process-gone', () => {
      if (this.wc === wc) this.clear()
    })
  }

  /** Hides the box when its page is no longer in front, or has moved. */
  keep(front: WebContents | undefined, area: Rectangle): void {
    const same = this.area && (['x', 'y', 'width', 'height'] as const).every((side) => this.area![side] === area[side])
    if (this.wc && (this.wc !== front || !same)) this.clear()
  }

  clear = (): void => {
    clearTimeout(this.showing)
    clearTimeout(this.hiding)
    this.showing = undefined
    if (this.wc && !this.wc.isDestroyed()) this.wc.off('before-mouse-event', this.moved)
    this.wc = null
    this.shown = false
    if (this.win && !this.win.isDestroyed() && this.win.isVisible()) this.win.hide()
  }

  private hover(wc: WebContents, url: string): void {
    if (this.wc && this.wc !== wc) this.clear()
    clearTimeout(this.hiding)
    this.wc = wc
    this.url = url
    this.area = this.deps.area()
    if (this.shown) this.send()
    else this.showing ??= setTimeout(() => this.show(), SHOW_MS)
  }

  private leave(wc: WebContents): void {
    if (this.wc !== wc) return
    if (!this.shown) return this.clear()
    clearTimeout(this.hiding)
    this.hiding = setTimeout(this.clear, HIDE_MS)
  }

  private show(): void {
    this.showing = undefined
    const parent = this.deps.window()
    // A child window that shows brings its parent to the front, over another app or out of hiding. A page
    // view is part of the window, so the window has the focus while the keyboard is in the page.
    if (parent.isDestroyed() || !parent.isVisible() || parent.isMinimized() || !parent.isFocused()) return this.clear()
    const { x, y } = parent.getContentBounds()
    const area = this.deps.area()
    const cursor = screen.getCursorScreenPoint()
    this.right = this.under({ x: cursor.x - x - area.x, y: cursor.y - y - area.y })
    this.shown = true
    const win = this.win ?? this.make(parent)
    this.send()
    win.showInactive()
    // Placed after it shows: macOS moves a window that shows fully onto the screen, away from the page.
    this.place(win)
    this.wc?.on('before-mouse-event', this.moved)
  }

  private readonly moved = (_e: Event, mouse: MouseInputEvent): void => {
    const right = this.under(mouse)
    if (right === this.right || !this.win) return
    this.right = right
    this.place(this.win)
    this.send()
  }

  private width = (): number => Math.min(WIDTH, Math.floor(this.deps.area().width / 2))

  /** True when the pointer, measured from the page's top left, is where the box stands on the left. */
  private under = ({ x, y }: Point): boolean => {
    const { height } = this.deps.area()
    return x >= -NEAR && x < this.width() + NEAR && y > height - HEIGHT - NEAR && y < height + NEAR
  }

  private place(win: BrowserWindow): void {
    const { x, y } = this.deps.window().getContentBounds()
    const area = this.deps.area()
    const width = this.width()
    const left = this.right ? area.x + area.width - width : area.x
    win.setBounds({ x: x + left, y: y + area.y + area.height - HEIGHT, width, height: HEIGHT })
  }

  private send(): void {
    if (!this.win || this.win.isDestroyed()) return
    const data: LinkStatusData = { ...linkParts(this.url), right: this.right, colors: this.deps.colors() }
    this.win.webContents.send('link-status', data)
  }

  /** One window for the whole app, made for the first link. */
  private make(parent: BrowserWindow): BrowserWindow {
    const win = statusWindow(parent)
    this.win = win
    // The first address is sent before the page listens.
    win.webContents.once('did-finish-load', () => this.send())
    parent.on('blur', this.clear)
    parent.on('move', this.clear)
    parent.on('resize', this.clear)
    parent.on('hide', this.clear)
    parent.on('minimize', this.clear)
    parent.on('enter-full-screen', this.clear)
    parent.on('leave-full-screen', this.clear)
    return win
  }
}
