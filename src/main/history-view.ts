import { ipcMain, Menu, type BrowserWindow, type WebContents } from 'electron'
import { historyPage, MAX_VISITS, type Visit } from '../shared/history'

const HOUR_MS = 60 * 60 * 1000

type Deps = {
  win: () => BrowserWindow
  fromChrome: (e: { sender: WebContents }) => boolean
  onChrome: (channel: string, run: (...args: unknown[]) => void) => void
  visits: () => Visit[]
  /** Removes visits from the list and the file. */
  remove: (gone: (visit: Visit) => boolean) => void
  confirm: (message: string, detail: string) => Promise<boolean>
  spaceName: (profileId: string) => string | undefined
}

/** The History view of the sidebar. It gets one page of one space at a time, and only the window UI may ask. */
export function wireHistoryView(deps: Deps): void {
  ipcMain.handle('history:list', (e, profileId, query, limit) => {
    if (!deps.fromChrome(e) || typeof profileId !== 'string' || typeof query !== 'string') return { visits: [], more: false }
    if (!Number.isInteger(limit) || limit < 1) return { visits: [], more: false }
    return historyPage(deps.visits(), profileId, query.slice(0, 200), Math.min(limit, MAX_VISITS))
  })
  deps.onChrome('history:remove', (profileId, url) => {
    if (typeof profileId !== 'string' || typeof url !== 'string') return
    deps.remove((visit) => visit.profileId === profileId && visit.url === url)
  })
  deps.onChrome('history:clear-menu', (profileId) => {
    if (typeof profileId !== 'string') return
    const space = deps.spaceName(profileId)
    if (space === undefined) return
    // A visit with no time is in no range but the whole history.
    const clear = async (message: string, since: number) => {
      const detail = `The pages are removed from the space "${space}". Other spaces keep their history.`
      if (!(await deps.confirm(message, detail))) return
      deps.remove((visit) => visit.profileId === profileId && (since === 0 || (visit.at ?? 0) >= since))
    }
    Menu.buildFromTemplate([
      { label: 'Last hour in this space...', click: () => void clear('Clear the last hour of history?', Date.now() - HOUR_MS) },
      { label: 'Today in this space...', click: () => void clear("Clear today's history?", new Date().setHours(0, 0, 0, 0)) },
      { label: 'All history of this space...', click: () => void clear('Clear all history of this space?', 0) }
    ]).popup({ window: deps.win() })
  })
}
