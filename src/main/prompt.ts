import { BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import { MAX_SECRET_LENGTH } from '../shared/secret'
import type { PromptData } from '../shared/types'

/** Open cards by the id of their page. An answer counts only from the card it belongs to. */
type Registry<T> = Map<number, (answer: T) => void>
const allowCards: Registry<boolean> = new Map()
const secretCards: Registry<string | null> = new Map()

ipcMain.on('prompt:answer', (e, allow) => {
  allowCards.get(e.sender.id)?.(allow === true)
  // A secret card takes its value from prompt:secret, so any plain answer from it is a cancel.
  secretCards.get(e.sender.id)?.(null)
})
ipcMain.on('prompt:secret', (e, value) => {
  if (typeof value === 'string' && value.length > 0 && value.length <= MAX_SECRET_LENGTH) {
    secretCards.get(e.sender.id)?.(value)
  }
})

/**
 * Shows a card as a floating panel. It opens without taking focus. Closing it by any route, or
 * the asking command going away, ends it with `none`. Only an explicit answer resolves anything else.
 */
function showCard<T>(registry: Registry<T>, data: PromptData, gone: AbortSignal, none: T): Promise<T> {
  // An abort that already happened fires no event, so the card would stay open for nobody.
  if (gone.aborted) return Promise.resolve(none)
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
    const settle = (answer: T) => {
      if (!registry.delete(id)) return
      resolve(answer)
      if (!win.isDestroyed()) win.close()
    }
    registry.set(id, settle)
    win.on('closed', () => settle(none))
    win.once('ready-to-show', () => {
      win.setAlwaysOnTop(true, 'floating')
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
      win.showInactive()
    })
    gone.addEventListener('abort', () => settle(none), { once: true })

    const query = { data: JSON.stringify(data) }
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (devUrl) void win.loadURL(`${devUrl}/prompt.html?${new URLSearchParams(query)}`)
    else void win.loadFile(join(__dirname, '../renderer/prompt.html'), { query })
  })
}

/** Asks the user to allow something. Only an explicit Allow resolves true. */
export function askUser(data: PromptData, gone: AbortSignal): Promise<boolean> {
  return showCard(allowCards, data, gone, false)
}

/** Asks the user to type a secret. Resolves with the value, or null when the user cancels. */
export function askSecret(data: PromptData, gone: AbortSignal): Promise<string | null> {
  return showCard(secretCards, data, gone, null)
}
