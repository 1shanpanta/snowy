import { keyOf, type Bookmark } from './bookmarks'
import type { Visit } from './history'
import type { Palette } from './look'
import { SEARCH, toUrl } from './url'

export type PaletteTab = { id: string; title: string; url: string; profile: string }

export const COMMANDS = {
  'new-tab': 'New tab',
  'reopen-tab': 'Reopen closed tab',
  'open-last': 'Open last',
  home: 'Open Home',
  'stop-agents': 'Stop all agents',
  'resume-agents': 'Resume agents'
} as const

export type CommandName = keyof typeof COMMANDS

/** The commands that make sense now. Open last needs a mention to open, and reopen needs a closed tab. */
export function availableCommands(now: { canReopen: boolean; canOpenLast: boolean; agentsStopped: boolean }): CommandName[] {
  const names: CommandName[] = ['new-tab']
  if (now.canReopen) names.push('reopen-tab')
  if (now.canOpenLast) names.push('open-last')
  names.push('home', now.agentsStopped ? 'resume-agents' : 'stop-agents')
  return names
}

export type PaletteAction =
  | { type: 'open'; input: string }
  | { type: 'activate'; tabId: string }
  | { type: 'command'; name: CommandName }

export type PaletteItem = { id: string; label: string; hint: string; action: PaletteAction }

/** What the command bar window starts with. */
export type PaletteData = { tabs: PaletteTab[]; available: CommandName[]; colors: Palette }

/** What main found for the typed text. */
export type PaletteMatches = { bookmarks: Bookmark[]; history: Visit[] }

export type PaletteApi = {
  run(action: PaletteAction): void
  close(): void
  /** The bookmarks and visited pages that match the typed text. Main searches them, so the lists never travel in the window address. */
  search(query: string): Promise<PaletteMatches>
}

/** `!gh react` searches GitHub. `%s` is the encoded query. */
export const BANGS: Record<string, { name: string; url: string }> = {
  gh: { name: 'GitHub', url: 'https://github.com/search?q=%s' },
  yt: { name: 'YouTube', url: 'https://www.youtube.com/results?search_query=%s' },
  g: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
  w: { name: 'Wikipedia', url: 'https://en.wikipedia.org/w/index.php?search=%s' },
  mdn: { name: 'MDN', url: 'https://developer.mozilla.org/en-US/search?q=%s' },
  npm: { name: 'npm', url: 'https://www.npmjs.com/search?q=%s' }
}

const MAX_TABS = 5
const MAX_BOOKMARKS = 4
const MAX_HISTORY = 5
const MAX_COMMANDS = 3
const MAX_IDLE_TABS = 8

const has = (text: string, needle: string) => text.toLowerCase().includes(needle)

/** The URL for a bang search, or null when the text is not a bang with a query. */
export function expandBang(text: string): { name: string; url: string; query: string } | null {
  const match = /^!(\w+)\s+(.+)$/.exec(text.trim())
  const word = match?.[1]?.toLowerCase()
  // `!constructor` must not read a property that every object has.
  const bang = word && Object.hasOwn(BANGS, word) ? BANGS[word] : undefined
  const query = match?.[2]?.trim()
  if (!bang || !query) return null
  return { name: bang.name, url: bang.url.replace('%s', encodeURIComponent(query)), query }
}

/**
 * What the command bar lists for a query. The first item is what Enter does for the typed text,
 * then matching tabs, then matching commands. An empty query lists tabs and commands.
 */
export function buildResults(
  query: string,
  tabs: PaletteTab[],
  available: CommandName[],
  bookmarks: Bookmark[] = [],
  history: Visit[] = [],
  bangs = true
): PaletteItem[] {
  // `bookmarks` and `history` are the matches main found for this query. An empty query lists none.
  const q = query.trim()
  const items: PaletteItem[] = []

  if (q) {
    const bang = bangs ? expandBang(q) : null
    if (bang) {
      items.push({
        id: 'typed',
        label: `Search ${bang.name} for "${bang.query}"`,
        hint: 'Bang',
        action: { type: 'open', input: bang.url }
      })
    } else {
      const url = toUrl(q)
      if (url) {
        const isSearch = url.startsWith(SEARCH)
        items.push({
          id: 'typed',
          label: isSearch ? `Search for "${q}"` : `Open ${q}`,
          hint: isSearch ? 'Search' : 'Go',
          action: { type: 'open', input: q }
        })
      }
    }
  }

  const needle = q.toLowerCase()
  const matchingTabs = tabs.filter((tab) => !needle || has(tab.title, needle) || has(tab.url, needle))
  for (const tab of matchingTabs.slice(0, q ? MAX_TABS : MAX_IDLE_TABS)) {
    items.push({ id: `tab:${tab.id}`, label: tab.title || tab.url, hint: tab.profile, action: { type: 'activate', tabId: tab.id } })
  }

  // An id names what its line opens, not the place of the line, so a mark can follow it.
  bookmarks.slice(0, MAX_BOOKMARKS).forEach((bookmark) => {
    items.push({
      id: `bookmark:${keyOf(bookmark)}`,
      label: bookmark.title,
      hint: bookmark.folder.at(-1) ?? 'Bookmark',
      action: { type: 'open', input: bookmark.url }
    })
  })

  history.slice(0, MAX_HISTORY).forEach((visit) => {
    items.push({
      id: `history:${visit.url}`,
      label: visit.title || visit.url,
      hint: 'History',
      action: { type: 'open', input: visit.url }
    })
  })

  const matchingCommands = available.filter((name) => !needle || has(COMMANDS[name], needle))
  for (const name of matchingCommands.slice(0, q ? MAX_COMMANDS : available.length)) {
    items.push({ id: `cmd:${name}`, label: COMMANDS[name], hint: 'Command', action: { type: 'command', name } })
  }
  return items
}
