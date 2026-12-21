import { BrowserWindow, type Rectangle } from 'electron'
import { join } from 'node:path'
import type { AgentEvent } from '../shared/types'

/**
 * A transparent window above the page area. It draws the agent's pointer and glow outside the
 * page, so no page script can see it, and it lets every mouse event through to the page.
 */
export class Overlay {
  private readonly win: BrowserWindow

  constructor(parent: BrowserWindow) {
    this.win = new BrowserWindow({
      parent,
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      focusable: false,
      resizable: false,
      skipTaskbar: true,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: join(__dirname, '../preload/overlay.js'),
        sandbox: true,
        contextIsolation: true
      }
    })
    this.win.setIgnoreMouseEvents(true)
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (devUrl) void this.win.loadURL(`${devUrl}/overlay.html`)
    else void this.win.loadFile(join(__dirname, '../renderer/overlay.html'))
  }

  /** Places the overlay over the page area, or hides it when no agent tab is in front. */
  place(area: Rectangle | null): void {
    if (this.win.isDestroyed()) return
    if (!area) {
      if (this.win.isVisible()) this.win.hide()
      return
    }
    this.win.setBounds(area)
    if (!this.win.isVisible()) this.win.showInactive()
  }

  send(event: AgentEvent): void {
    if (!this.win.isDestroyed()) this.win.webContents.send('agent-event', event)
  }
}
