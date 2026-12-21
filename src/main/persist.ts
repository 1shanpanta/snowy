import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { Group, Tab } from '../shared/types'

/** The part of a tab that survives a restart. Agent tabs are never saved. */
export type SavedTab = Pick<Tab, 'id' | 'profileId' | 'groupId' | 'url' | 'title' | 'favicon'>

export type SavedState = { groups: Group[]; tabs: SavedTab[]; activeTabId: string | null }

const VERSION = 1
const MAX_TABS = 1000
const MAX_ID = 100
const MAX_URL = 8192
const MAX_TITLE = 300
const OPEN_SCHEMES = ['http:', 'https:', 'file:']

const empty = (): SavedState => ({ groups: [], tabs: [], activeTabId: null })

export const serializeTabs = (state: SavedState): string => JSON.stringify({ version: VERSION, ...state })

const id = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_ID

/** Tab URLs are loaded at start, so a file that was edited by hand may carry only http, https and file. */
function loadable(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_URL) return false
  try {
    return OPEN_SCHEMES.includes(new URL(value).protocol)
  } catch {
    return false
  }
}

/** Reads tabs.json. Bad JSON gives an empty state, and a bad entry is skipped, so a damaged file never blocks start. */
export function parseTabs(text: string): SavedState {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return empty()
  }
  const root = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>
  if (root['version'] !== VERSION) return empty()

  const groups: Group[] = []
  const groupIds = new Set<string>()
  for (const item of Array.isArray(root['groups']) ? root['groups'] : []) {
    const g = (item ?? {}) as Record<string, unknown>
    if (!id(g['id']) || !id(g['profileId']) || !id(g['name']) || groupIds.has(g['id'])) continue
    groupIds.add(g['id'])
    groups.push({ id: g['id'], profileId: g['profileId'], name: g['name'] })
  }

  const tabs: SavedTab[] = []
  const tabIds = new Set<string>()
  for (const item of Array.isArray(root['tabs']) ? root['tabs'] : []) {
    const t = (item ?? {}) as Record<string, unknown>
    if (tabs.length >= MAX_TABS) break
    if (!id(t['id']) || !id(t['profileId']) || !id(t['groupId']) || !loadable(t['url']) || tabIds.has(t['id'])) continue
    tabIds.add(t['id'])
    const title = typeof t['title'] === 'string' ? t['title'].slice(0, MAX_TITLE) : ''
    const favicon = typeof t['favicon'] === 'string' && /^https?:\/\//i.test(t['favicon']) ? t['favicon'] : null
    tabs.push({ id: t['id'], profileId: t['profileId'], groupId: t['groupId'], url: t['url'], title, favicon })
  }

  const active = root['activeTabId']
  return { groups, tabs, activeTabId: typeof active === 'string' && tabIds.has(active) ? active : null }
}

/** Reads the saved tabs. A missing file is a first start. Any other read error goes to `onError`. Both give an empty state. */
export function readTabs(file: string, onError: (error: unknown) => void): SavedState {
  try {
    return parseTabs(readFileSync(file, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') onError(error)
    return empty()
  }
}

/** Writes through a temp file, so a crash leaves the old file whole. The file is private to the user. */
export function writeFileAtomic(path: string, text: string): void {
  const temp = `${path}.tmp`
  writeFileSync(temp, text, { mode: 0o600 })
  chmodSync(temp, 0o600)
  renameSync(temp, path)
}

/**
 * Saves the tab state after a quiet period. A write that would change nothing is skipped.
 * A failed write goes to `onError` and is tried again at the next change.
 */
export function createTabSaver(file: string, read: () => SavedState, delayMs: number, onError: (error: unknown) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let last = ''
  const run = (): void => {
    timer = undefined
    const text = serializeTabs(read())
    if (text === last) return
    try {
      writeFileAtomic(file, text)
      last = text
    } catch (error) {
      onError(error)
    }
  }
  return {
    schedule(): void {
      clearTimeout(timer)
      timer = setTimeout(run, delayMs)
    },
    /** Writes now, if a write is waiting. Called when the app quits. */
    flush(): void {
      if (timer === undefined) return
      clearTimeout(timer)
      run()
    }
  }
}
