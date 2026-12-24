import { BrowserWindow, ipcMain, type Rectangle, type WebContents } from 'electron'
import type { Palette } from '../shared/look'
import type { SuggestionAnchor, SuggestionEvent, SuggestionRow } from '../shared/suggestions'
import { chromePrefs, loadPage } from './window-page'

const MIN_WIDTH = 420
/** The room for the shadow around the list. The numbers match suggestions.css. */
const SIDE = 10
const TOP = 2
const MAX_ROWS = 20

const isRow = (value: unknown): value is SuggestionRow => {
  const row = value as Partial<Record<keyof SuggestionRow, unknown>> | null
  return !!row && [row.id, row.label, row.hint, row.icon].every((field) => typeof field === 'string')
}

const isAnchor = (value: unknown): value is SuggestionAnchor => {
  const anchor = value as Partial<Record<keyof SuggestionAnchor, unknown>> | null
  return !!anchor && [anchor.x, anchor.y, anchor.width].every(Number.isFinite)
}

type Wanted = { rows: SuggestionRow[]; selected: number; anchor: SuggestionAnchor }

/**
 * The list under the address field. The page view covers the window UI there, so it is a window of its
 * own. It cannot take focus, so the keyboard stays in the field. One window is kept for all lists.
 */
export class Suggestions {
  private win: BrowserWindow | null = null
  private loaded = false
  private wanted: Wanted | null = null
  private height = 0

  constructor(
    private readonly parent: () => BrowserWindow,
    private readonly colors: () => Palette
  ) {
    ipcMain.on('suggestions:show', (e, rows, selected, anchor) => {
      if (e.sender !== parent().webContents) return
      if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_ROWS || !rows.every(isRow)) return
      if (Number.isInteger(selected) && isAnchor(anchor)) this.show({ rows, selected, anchor })
    })
    ipcMain.on('suggestions:hide', (e) => {
      if (e.sender === parent().webContents) this.hide()
    })
    ipcMain.on('suggestions:drawn', (e, height) => {
      if (this.owns(e.sender) && Number.isFinite(height)) this.drawn(height as number)
    })
    ipcMain.on('suggestions:hover', (e, index) => {
      if (this.owns(e.sender) && Number.isInteger(index)) this.tell({ type: 'hover', index: index as number })
    })
    ipcMain.on('suggestions:pick', (e, index, newTab) => {
      if (this.owns(e.sender) && Number.isInteger(index)) this.tell({ type: 'pick', index: index as number, newTab: newTab === true })
    })
  }

  private owns(sender: WebContents): boolean {
    return this.win !== null && !this.win.isDestroyed() && this.win.webContents === sender
  }

  /** Keeps the list under the field when the window moves. */
  place(): void {
    if (this.wanted && this.win && !this.win.isDestroyed()) this.win.setBounds(this.bounds(this.wanted.anchor))
  }

  hide(): void {
    this.wanted = null
    if (!this.win || this.win.isDestroyed() || !this.win.isVisible()) return
    // Empty before it hides, so the next list does not start with a picture of this one.
    this.win.webContents.send('suggestions:data', { rows: [], selected: 0, colors: this.colors() })
    this.win.hide()
  }

  /** Closes the list for a reason the window UI does not see, such as a click in the page. */
  dismiss(): void {
    if (!this.wanted) return
    this.hide()
    this.tell({ type: 'closed' })
  }

  private tell(event: SuggestionEvent): void {
    const parent = this.parent()
    if (!parent.isDestroyed()) parent.webContents.send('suggestions:event', event)
  }

  private show(wanted: Wanted): void {
    this.wanted = wanted
    if (!this.win || this.win.isDestroyed()) return this.create()
    this.place()
    if (this.loaded) this.send()
  }

  private send(): void {
    if (!this.wanted) return
    const { rows, selected } = this.wanted
    this.win?.webContents.send('suggestions:data', { rows, selected, colors: this.colors() })
  }

  private drawn(height: number): void {
    if (!this.wanted || !this.win) return
    this.height = height
    this.place()
    if (this.win.isVisible()) return
    this.win.showInactive()
    // macOS pulls a window that opens past a screen edge back onto the screen, away from the field.
    this.place()
  }

  private bounds(anchor: SuggestionAnchor): Rectangle {
    const parent = this.parent()
    const content = parent.getContentBounds()
    // The window UI can be zoomed, and then its pixels are not the pixels of the screen.
    const zoom = parent.webContents.getZoomFactor()
    const width = Math.min(Math.max(Math.round(anchor.width * zoom), MIN_WIDTH), content.width - 2 * SIDE)
    const x = Math.max(SIDE, Math.min(Math.round(anchor.x * zoom), content.width - width - SIDE))
    const y = Math.round(anchor.y * zoom) - TOP
    return {
      x: content.x + x - SIDE,
      y: content.y + y,
      width: width + 2 * SIDE,
      height: Math.max(1, Math.min(Math.ceil(this.height), content.height - y))
    }
  }

  private create(): void {
    const win = new BrowserWindow({
      parent: this.parent(),
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      focusable: false,
      // Without it, the first click on a window that is not the key window does nothing.
      acceptFirstMouse: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      backgroundColor: '#00000000',
      // A hidden window must still draw, or it shows an old list for a moment.
      webPreferences: { ...chromePrefs('suggestions'), backgroundThrottling: false }
    })
    this.win = win
    this.loaded = false
    this.height = 0
    this.place()
    void loadPage(win, 'suggestions').then(() => {
      this.loaded = true
      this.send()
    })
  }
}
