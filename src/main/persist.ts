import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { Group, Tab } from '../shared/types'

/** The part of a tab that survives a restart. Agent tabs are never saved. */
export type SavedTab = Pick<Tab, 'id' | 'profileId' | 'groupId' | 'url' | 'title' | 'favicon'> & { pinned?: true }

export type SavedState = { groups: Group[]; tabs: SavedTab[]; activeTabId: string | null }

const VERSION = 1
const MAX_TABS = 1000
const MAX_ID = 100
// The longest address Chromium loads. A tab over the limit is dropped, so the limit is not below it.
const MAX_URL = 2 * 1024 * 1024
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

/** Reads the object from tabs.json. A bad entry is skipped, so a damaged file never blocks start. */
export function parseTabs(root: Record<string, unknown>): SavedState {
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
    const pinned = t['pinned'] === true && { pinned: true as const }
    tabs.push({ id: t['id'], profileId: t['profileId'], groupId: t['groupId'], url: t['url'], title, favicon, ...pinned })
  }

  const active = root['activeTabId']
  return { groups, tabs, activeTabId: typeof active === 'string' && tabIds.has(active) ? active : null }
}

/** Moves a file that cannot be used to `<name>.bad`, so the next save does not destroy it. */
export function setAside(file: string, error: unknown, onBad: (error: unknown) => void): void {
  try {
    renameSync(file, `${file}.bad`)
  } catch (failed) {
    console.error('snowy: could not set the file aside', failed)
  }
  onBad(error)
}

/**
 * The object in a saved file, or null when there is none. A whole file is a JSON object of this
 * version with a list under `key`. A file that cannot be used is set aside.
 */
export function readSaved(file: string, key: string, onBad: (error: unknown) => void): Record<string, unknown> | null {
  try {
    const text = readFileSync(file, 'utf8')
    let root: Record<string, unknown> | null = null
    try {
      root = JSON.parse(text) as Record<string, unknown> | null
    } catch {
      // Bad JSON is reported the same way as any other file that is not a saved file.
    }
    if (root?.['version'] === VERSION && Array.isArray(root[key])) return root
    setAside(file, new Error('not a saved file'), onBad)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') setAside(file, error, onBad)
  }
  return null
}

/** Reads the saved tabs. A missing file is a first start. A file that cannot be used is set aside. Both give an empty state. */
export function readTabs(file: string, onBad: (error: unknown) => void): SavedState {
  const root = readSaved(file, 'tabs', onBad)
  return root ? parseTabs(root) : empty()
}

/** Writes through a temp file, so a crash leaves the old file whole. The file is private to the user. */
export function writeFileAtomic(path: string, data: string | Uint8Array): void {
  const temp = `${path}.tmp`
  writeFileSync(temp, data, { mode: 0o600 })
  chmodSync(temp, 0o600)
  renameSync(temp, path)
}

/** Only a saved `false` hides the sidebar, so a missing or damaged file shows it. */
export function readSidebar(file: string): boolean {
  try {
    return readFileSync(file, 'utf8') !== 'false'
  } catch {
    return true
  }
}

/** A page that changes its title all the time never gives a quiet period, so a write waits this long at most. */
const MAX_WAIT_MS = 10_000

/**
 * Saves the text after a quiet period. A write that would change nothing is skipped.
 * A failed write goes to `onError` and is tried again at the next change.
 */
export function createSaver(file: string, read: () => string, delayMs: number, onError: (error: unknown) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let last = ''
  let due = 0
  const write = (text: string): void => {
    writeFileAtomic(file, text)
    last = text
  }
  const run = (): void => {
    timer = undefined
    const text = read()
    if (text === last) return
    try {
      write(text)
    } catch (error) {
      onError(error)
    }
  }
  return {
    schedule(): void {
      if (timer === undefined) due = Date.now() + MAX_WAIT_MS
      clearTimeout(timer)
      timer = setTimeout(run, Math.min(delayMs, due - Date.now()))
    },
    /** Writes now, if a write is waiting. Called when the app quits. */
    flush(): void {
      if (timer === undefined) return
      clearTimeout(timer)
      run()
    },
    /** Writes now, also when the text is the same as before. A failed write throws. */
    save(): void {
      clearTimeout(timer)
      timer = undefined
      write(read())
    }
  }
}

export function createTabSaver(file: string, read: () => SavedState, delayMs: number, onError: (error: unknown) => void) {
  return createSaver(file, () => serializeTabs(read()), delayMs, onError)
}
