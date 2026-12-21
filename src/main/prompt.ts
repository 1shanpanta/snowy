import { BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import type { ConnectPrompt } from '../shared/types'

let current: { win: BrowserWindow; settle: (allow: boolean) => void } | null = null

ipcMain.on('prompt:answer', (e, allow) => {
  if (current && e.sender === current.win.webContents) current.settle(allow === true)
})

/**
 * Shows the connection card as a floating panel. It opens without taking focus, and closing
 * it by any route, or the asking command going away, ends it. Only the Allow button resolves true.
 */
export function askConnect(data: ConnectPrompt, gone: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    // A panel floats over every app without activating snowy, so the card is seen and focus stays put.
    const win = new BrowserWindow({
      type: 'panel',
      show: false,
      width: 380,
      height: 300,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      alwaysOnTop: true,
      acceptFirstMouse: true,
      backgroundColor: '#0f1a2e',
      webPreferences: {
        preload: join(__dirname, '../preload/prompt.js'),
        sandbox: true,
        contextIsolation: true
      }
    })
    const settle = (allow: boolean) => {
      if (current?.win !== win) return
      current = null
      resolve(allow)
      if (!win.isDestroyed()) win.close()
    }
    current = { win, settle }
    win.on('closed', () => settle(false))
    win.once('ready-to-show', () => {
      win.setAlwaysOnTop(true, 'floating')
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
      win.showInactive()
    })
    gone.addEventListener('abort', () => settle(false), { once: true })

    const query = { data: JSON.stringify(data) }
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (devUrl) void win.loadURL(`${devUrl}/prompt.html?${new URLSearchParams(query)}`)
    else void win.loadFile(join(__dirname, '../renderer/prompt.html'), { query })
  })
}
