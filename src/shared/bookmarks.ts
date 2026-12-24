/** One saved page. `folder` is the path of folders above it, outermost first. */
export type Bookmark = { title: string; url: string; folder: string[] }

export const MAX_BOOKMARKS = 20_000
const MAX_TITLE = 200
const MAX_URL = 4096
const MAX_DEPTH = 12

/** A title or folder name cut to size, never through the middle of an emoji. */
export const cut = (name: string) => name.slice(0, MAX_TITLE).replace(/[\uD800-\uDBFF]$/, '')

/** A bookmark opens a page, so only http and https are kept. A javascript: bookmarklet is dropped. */
function clean(title: unknown, url: unknown, folder: string[]): Bookmark | null {
  if (typeof url !== 'string') return null
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  // The saved form is checked, because encoding can make it much longer than the text given.
  if (parsed.href.length > MAX_URL) return null
  const name = typeof title === 'string' ? cut(title.trim()) : ''
  return { title: name || parsed.hostname, url: parsed.href, folder: folder.slice(0, MAX_DEPTH) }
}

/** The address without a name and a password. */
export function withoutLogin(url: string): string {
  if (!URL.canParse(url)) return url
  const parsed = new URL(url)
  parsed.username = ''
  parsed.password = ''
  return parsed.href
}

/** The page the user is on, as a bookmark at the top level. Null when it is not a web page. It never keeps a password. */
export const pageBookmark = (title: string, url: string): Bookmark | null => clean(title, withoutLogin(url), [])

const CHROMIUM_ROOTS: Record<string, string> = {
  bookmark_bar: 'Bookmarks bar',
  other: 'Other bookmarks',
  synced: 'Mobile bookmarks'
}

type ChromiumNode = { type?: string; name?: string; url?: string; children?: unknown }

/** Reads the `Bookmarks` file of a Chromium browser (Chrome, Brave, Edge, Comet). Bad JSON gives an empty list. */
export function parseChromiumBookmarks(text: string): Bookmark[] {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return []
  }
  const roots = ((data as { roots?: Record<string, unknown> } | null)?.roots ?? {}) as Record<string, unknown>
  const found: Bookmark[] = []
  const walk = (node: unknown, folder: string[]): void => {
    if (typeof node !== 'object' || node === null || found.length >= MAX_BOOKMARKS) return
    const item = node as ChromiumNode
    if (item.type === 'url') {
      const bookmark = clean(item.name, item.url, folder)
      if (bookmark) found.push(bookmark)
    } else if (Array.isArray(item.children) && folder.length < MAX_DEPTH) {
      const name = typeof item.name === 'string' && item.name.trim() ? cut(item.name.trim()) : 'Folder'
      for (const child of item.children) walk(child, [...folder, name])
    }
  }
  for (const [key, label] of Object.entries(CHROMIUM_ROOTS)) {
    const root = roots[key] as ChromiumNode | undefined
    if (root && Array.isArray(root.children)) for (const child of root.children) walk(child, [label])
  }
  return found
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function decode(text: string): string {
  return text
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] === '#') {
        const point = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
        return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole
      }
      return ENTITIES[code.toLowerCase()] ?? whole
    })
}

const HREF = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i

/**
 * Reads a bookmarks HTML export (the Netscape format that Safari, Firefox, Chrome and Arc all write).
 * Each `<H3>` names the folder that the next `<DL>` opens.
 */
export function parseBookmarksHtml(text: string): Bookmark[] {
  const found: Bookmark[] = []
  const stack: (string | null)[] = []
  let pending: string | null = null
  const tags = /<h3\b[^>]*>([\s\S]*?)<\/h3>|<a\b([^>]*)>([\s\S]*?)<\/a>|<(\/?)dl\b[^>]*>/gi
  for (let match = tags.exec(text); match !== null && found.length < MAX_BOOKMARKS; match = tags.exec(text)) {
    if (match[1] !== undefined) {
      pending = cut(decode(match[1]).trim()) || 'Folder'
    } else if (match[2] !== undefined) {
      const href = HREF.exec(match[2])
      const bookmark = clean(decode(match[3] ?? ''), href ? decode(href[1] ?? href[2] ?? '') : '', stack.filter((name): name is string => name !== null))
      if (bookmark) found.push(bookmark)
    } else if (match[4] === '/') {
      stack.pop()
    } else {
      stack.push(pending)
      pending = null
    }
  }
  return found
}

/** Identifies a saved bookmark: a page is in a folder at most once. JSON keeps a folder named "a/b" apart from "a" > "b". */
export const keyOf = (bookmark: Bookmark) => JSON.stringify([bookmark.folder, bookmark.url])

/** Adds the new bookmarks. A page already in the same folder is not added twice. */
export function mergeBookmarks(existing: Bookmark[], incoming: Bookmark[]): { all: Bookmark[]; added: number } {
  const all = [...existing]
  const seen = new Set(all.map(keyOf))
  let added = 0
  for (const bookmark of incoming) {
    if (all.length >= MAX_BOOKMARKS) break
    const key = keyOf(bookmark)
    if (seen.has(key)) continue
    seen.add(key)
    all.push(bookmark)
    added++
  }
  return { all, added }
}

/** The list without one bookmark. */
export function removeBookmark(list: Bookmark[], key: string): Bookmark[] {
  return list.filter((bookmark) => keyOf(bookmark) !== key)
}

/** True when the bookmark is in this folder or in a folder below it. */
export function inFolder(bookmark: Bookmark, folder: string[]): boolean {
  return folder.length > 0 && folder.every((name, depth) => bookmark.folder[depth] === name)
}

/** Changes the title and address of one bookmark in place. `error` is a plain reason when it cannot change. */
export function editBookmark(
  list: Bookmark[],
  key: string,
  title: string,
  url: string
): { all: Bookmark[] } | { error: string } {
  const index = list.findIndex((bookmark) => keyOf(bookmark) === key)
  const current = list[index]
  if (!current) return { error: 'That bookmark is gone.' }
  const next = clean(title, url.trim(), current.folder)
  if (!next) return { error: 'A bookmark needs a full http or https address.' }
  const nextKey = keyOf(next)
  if (nextKey !== key && list.some((bookmark) => keyOf(bookmark) === nextKey)) return { error: 'This folder already has that page.' }
  return { all: list.with(index, next) }
}

/** Bookmarks whose title, address or folder contains every word of the query. */
export function searchBookmarks(list: Bookmark[], query: string, limit: number): Bookmark[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const out: Bookmark[] = []
  for (const bookmark of list) {
    const haystack = `${bookmark.title} ${bookmark.url} ${bookmark.folder.join(' ')}`.toLowerCase()
    if (words.every((word) => haystack.includes(word))) out.push(bookmark)
    if (out.length >= limit) break
  }
  return out
}

/** Reads the object from bookmarks.json. A bad entry gives fewer bookmarks, never a crash. */
export function parseSavedBookmarks(root: Record<string, unknown>): Bookmark[] {
  const list = root['bookmarks']
  if (!Array.isArray(list)) return []
  const found: Bookmark[] = []
  for (const item of list.slice(0, MAX_BOOKMARKS)) {
    const entry = (item ?? {}) as Record<string, unknown>
    const folder = Array.isArray(entry['folder']) ? entry['folder'].filter((name): name is string => typeof name === 'string') : []
    const bookmark = clean(entry['title'], entry['url'], folder)
    if (bookmark) found.push(bookmark)
  }
  return found
}
