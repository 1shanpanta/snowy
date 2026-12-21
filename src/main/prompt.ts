import { BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import type { PromptData } from '../shared/types'

/** Open cards by the id of their page. An answer counts only from the card it belongs to. */
const open = new Map<number, (allow: boolean) => void>()

ipcMain.on('prompt:answer', (e, allow) => open.get(e.sender.id)?.(allow === true))

/**
 * Shows a card as a floating panel. It opens without taking focus. Closing it by any route, or
 * the asking command going away, ends it as a no. Only an explicit Allow resolves true.
 */
export function askUser(data: PromptData, gone: AbortSignal): Promise<boolean> {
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
    const id = win.webContents.id
    const settle = (allow: boolean) => {
      if (!open.delete(id)) return
      resolve(allow)
      if (!win.isDestroyed()) win.close()
    }
    open.set(id, settle)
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
