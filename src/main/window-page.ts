import type { BrowserWindow, WebPreferences } from 'electron'
import { join } from 'node:path'

/** The web preferences of a window that draws snowy's own UI. */
export const chromePrefs = (preloadName: string): WebPreferences => ({
  preload: join(__dirname, `../preload/${preloadName}.js`),
  sandbox: true,
  contextIsolation: true
})

/** Loads one of snowy's own pages: from the dev server while developing, else the built file. */
export function loadPage(win: BrowserWindow, name: string, query?: Record<string, string>): Promise<void> {
  const dev = process.env['ELECTRON_RENDERER_URL']
  if (!dev) return win.loadFile(join(__dirname, `../renderer/${name}.html`), { query })
  return win.loadURL(`${dev}/${name}.html${query ? `?${new URLSearchParams(query)}` : ''}`)
}
