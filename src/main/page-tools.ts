import type { WebContents } from 'electron'

// openDevTools with no options docks the tools inside the page view, so they follow the tab, and keeps
// the side the user last chose.

export function toggleTools(wc: WebContents): void {
  if (wc.isDevToolsOpened()) wc.closeDevTools()
  else wc.openDevTools()
}

/** Opens the tools and runs `script` in them. `DevToolsAPI` is the door Chromium's own menu items use. */
function runInTools(wc: WebContents, script: string): void {
  const run = () =>
    wc.devToolsWebContents
      ?.executeJavaScript(script)
      .catch((error: unknown) => console.error('snowy: developer tools', error))
  if (wc.isDevToolsOpened()) return void run()
  wc.once('devtools-opened', () => void run())
  wc.openDevTools()
}

export const inspectElement = (wc: WebContents): void => runInTools(wc, 'DevToolsAPI.enterInspectElementMode()')

// DevToolsAPI can only flip the picker, and the tools have their own button for it, so their state decides.
const STOP_PICKER = `import('./ui/legacy/legacy.js').then((UI) => {
  const picker = UI.ActionRegistry.ActionRegistry.instance().getAction('elements.toggle-element-search')
  if (picker.toggled()) return picker.execute()
})`

/** While the element picker is on, a click picks an element in the tools and never reaches the page. */
export async function stopPicker(wc: WebContents): Promise<void> {
  if (wc.isDevToolsOpened()) await wc.devToolsWebContents?.executeJavaScript(STOP_PICKER)
}

export const showConsole =(wc: WebContents): void => runInTools(wc, "DevToolsAPI.showPanel('console')")

/** For work on snowy itself. In a window of their own, because page views lie on top of anything docked. */
export const openOwnTools = (wc: WebContents): void => wc.openDevTools({ mode: 'detach' })
