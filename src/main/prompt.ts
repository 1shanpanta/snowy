import { BrowserWindow, ipcMain } from 'electron'
import { MAX_SECRET_LENGTH } from '../shared/secret'
import type { PromptData } from '../shared/types'
import { chromePrefs, loadPage } from './window-page'

/** Open cards by the id of their page. An answer counts only from the card it belongs to. */
type Registry<T> = Map<number, (answer: T) => void>
const allowCards: Registry<boolean> = new Map()
const secretCards: Registry<string | null> = new Map()
export type SignIn = { name: string; password: string }
const signInCards: Registry<SignIn | null> = new Map()

ipcMain.on('prompt:answer', (e, allow) => {
  allowCards.get(e.sender.id)?.(allow === true)
  // These cards send their values on their own channel, so any plain answer from them is a cancel.
  secretCards.get(e.sender.id)?.(null)
  signInCards.get(e.sender.id)?.(null)
})
ipcMain.on('prompt:secret', (e, value) => {
  if (typeof value === 'string' && value.length > 0 && value.length <= MAX_SECRET_LENGTH) {
    secretCards.get(e.sender.id)?.(value)
  }
})
ipcMain.on('prompt:sign-in', (e, name, password) => {
  // Either one can be empty: some servers take only a name or only a password.
  const fits = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_SECRET_LENGTH
  if (fits(name) && fits(password)) signInCards.get(e.sender.id)?.({ name, password })
})

const WIDTH = 380
const HEIGHT = 300

/** A card that belongs to a window sits over it. Any other card floats over every app. */
function placement(parent: BrowserWindow | undefined) {
  if (!parent) return { type: 'panel', alwaysOnTop: true }
  const { x, y, width } = parent.getBounds()
  return { parent, x: x + Math.round((width - WIDTH) / 2), y: y + 120 }
}

/**
 * Shows a card. With no `parent` it opens without taking focus. Closing it by any route, or the
 * asker going away, ends it with `none`. Only an explicit answer resolves anything else.
 */
function showCard<T>(registry: Registry<T>, data: PromptData, gone: AbortSignal, none: T, parent?: BrowserWindow): Promise<T> {
  // An abort that already happened fires no event, so the card would stay open for nobody.
  if (gone.aborted) return Promise.resolve(none)
  return new Promise((resolve) => {
    // A panel floats over every app without activating snowy, so the card is seen and focus stays put.
    const win = new BrowserWindow({
      ...placement(parent),
      show: false,
      width: WIDTH,
      height: HEIGHT,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      acceptFirstMouse: true,
      backgroundColor: '#0f1a2e',
      webPreferences: chromePrefs('prompt')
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
      if (parent) {
        win.showInactive()
        // The user types here next. Not while snowy is behind another app.
        if (parent.isFocused()) win.focus()
        return
      }
      win.setAlwaysOnTop(true, 'floating')
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
      win.showInactive()
    })
    gone.addEventListener('abort', () => settle(none), { once: true })

    void loadPage(win, 'prompt', { data: JSON.stringify(data) })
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

/** Asks for a name and a password, over `parent`. Resolves with them, or null when the user cancels. */
export function askSignIn(data: PromptData, parent: BrowserWindow, gone: AbortSignal): Promise<SignIn | null> {
  return showCard(signInCards, data, gone, null, parent)
}
