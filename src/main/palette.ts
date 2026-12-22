import { BrowserWindow, type WebContents } from 'electron'
import type { PaletteData } from '../shared/palette'
import { chromePrefs, loadPage } from './window-page'

const WIDTH = 580
const HEIGHT = 420

/** The command bar: a small window over the main window. It closes when it loses focus. */
export class Palette {
  private win: BrowserWindow | null = null

  owns(sender: WebContents): boolean {
    return this.win !== null && !this.win.isDestroyed() && this.win.webContents === sender
  }

  close(): void {
    if (this.win && !this.win.isDestroyed()) this.win.close()
  }

  toggle(parent: BrowserWindow, data: PaletteData): void {
    if (this.win && !this.win.isDestroyed()) return this.close()
    const bounds = parent.getBounds()
    const win = new BrowserWindow({
      parent,
      show: false,
      width: WIDTH,
      height: HEIGHT,
      x: Math.round(bounds.x + (bounds.width - WIDTH) / 2),
      y: bounds.y + 90,
      frame: false,
      transparent: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      backgroundColor: '#00000000',
      webPreferences: chromePrefs('palette')
    })
    this.win = win
    win.once('ready-to-show', () => win.show())
    win.on('blur', () => win.close())
    win.on('closed', () => {
      if (this.win === win) this.win = null
    })
    void loadPage(win, 'palette', { data: JSON.stringify(data) })
  }
}
