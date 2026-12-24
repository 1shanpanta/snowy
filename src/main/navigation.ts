import type { NavigationEntry, WebContents } from 'electron'
import { plain } from './plain'

const MENU_LIMIT = 10
const LABEL_LIMIT = 60

type Watcher = {
  loading(on: boolean): void
  /** Back or Forward may now have somewhere else to go. */
  moved(): void
}

/** Returns a function that reads the history again, for a change that no event tells of. */
export function watchNavigation(wc: WebContents, { loading, moved }: Watcher): () => void {
  // Only a new document of the main frame starts it, so an in-page move and a frame that loads late, such
  // as an ad, do not. The end is the same as for a browser's spinner.
  wc.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) loading(true)
  })
  wc.on('did-stop-loading', () => loading(false))
  wc.on('render-process-gone', () => loading(false))
  // A move inside a frame adds to the history too, and the tab's address stays as it was.
  const read = () => `${wc.navigationHistory.canGoBack()} ${wc.navigationHistory.canGoForward()}`
  let last = 'false false'
  const reread = () => {
    last = read()
    moved()
  }
  const check = () => {
    if (read() !== last) reread()
  }
  wc.on('did-frame-navigate', check)
  wc.on('did-navigate-in-page', check)
  return reread
}

/** Menu text for a title or an address, which both come from the page. */
function label({ title, url }: NavigationEntry): string {
  const text = Array.from(plain(title || url))
  return text.length > LABEL_LIMIT ? `${text.slice(0, LABEL_LIMIT - 1).join('')}…` : text.join('')
}

/** The history entries on one side of the current one, nearest first. */
export function historyChoices(entries: NavigationEntry[], index: number, back: boolean): { index: number; label: string }[] {
  const side = entries.map((entry, at) => ({ index: at, label: label(entry) }))
  return (back ? side.slice(0, index).reverse() : side.slice(index + 1)).slice(0, MENU_LIMIT)
}
