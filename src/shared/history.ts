import { cut } from './bookmarks'
import { withoutLogin } from './url'

/** One page the user visited in one space. A visit saved by an older snowy has no `at`. */
export type Visit = { url: string; title: string; profileId: string; at?: number }

export const MAX_VISITS = 5000
const MAX_URL = 4096

const SECRET_KEYS = [
  'access_token', 'id_token', 'refresh_token', 'auth_token', 'session_token', 'token',
  'api_key', 'apikey', 'secret', 'password'
]

/** True for the parameters of a token or of a return from a sign-in. */
function secret(names: Iterable<string>): boolean {
  const keys = new Set([...names].map((name) => name.toLowerCase()))
  return SECRET_KEYS.some((key) => keys.has(key)) || (keys.has('code') && keys.has('state'))
}

/** The address as the history keeps it, or null when the page is not recorded. */
export function historyUrl(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(withoutLogin(url))
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  if (secret(parsed.searchParams.keys())) return null
  // A route names a page. Any other fragment is a place in one, or data such as a token.
  const route = /^#[/!]/.test(parsed.hash)
  if (!route || secret(Array.from(parsed.hash.matchAll(/([^#!/?&=]+)=/g), (match) => match[1]!))) parsed.hash = ''
  return parsed.href.length > MAX_URL ? null : parsed.href
}

/** Puts the visit first. `replaces` is an address of the same space that this visit takes the place of. */
export function addVisit(list: Visit[], visit: Visit, replaces?: string): Visit[] {
  const same = (other: Visit, url: string | undefined) => other.profileId === visit.profileId && other.url === url
  const title = cut(visit.title.trim()) || (list.find((other) => same(other, visit.url))?.title ?? '')
  const rest = list.filter((other) => !same(other, visit.url) && !same(other, replaces))
  return [{ ...visit, title }, ...rest].slice(0, MAX_VISITS)
}

export function nameVisit(list: Visit[], profileId: string, url: string, title: string): Visit[] {
  const name = cut(title.trim())
  if (!name) return list
  return list.map((visit) => (visit.profileId === profileId && visit.url === url ? { ...visit, title: name } : visit))
}

const wordsOf = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean)

/** True when the title or the address contains every word. */
function matches(visit: Visit, words: string[]): boolean {
  const haystack = `${visit.title} ${visit.url}`.toLowerCase()
  return words.every((word) => haystack.includes(word))
}

/** The visits of one space that match the query. An empty query finds none. */
export function searchHistory(list: Visit[], profileId: string, query: string, skip: Set<string>, limit: number): Visit[] {
  const words = wordsOf(query)
  if (words.length === 0) return []
  const out: Visit[] = []
  for (const visit of list) {
    if (visit.profileId !== profileId || skip.has(visit.url)) continue
    if (matches(visit, words)) out.push(visit)
    if (out.length >= limit) break
  }
  return out
}

/** The newest `limit` visits of one space that match the query, and whether there are more. */
export function historyPage(list: Visit[], profileId: string, query: string, limit: number): HistoryPage {
  const words = wordsOf(query)
  const visits: Visit[] = []
  for (const visit of list) {
    if (visit.profileId !== profileId || !matches(visit, words)) continue
    if (visits.length === limit) return { visits, more: true }
    visits.push(visit)
  }
  return { visits, more: false }
}

export type HistoryPage = { visits: Visit[]; more: boolean }

/** Reads the object from history.json. A bad entry is skipped. */
export function parseSavedHistory(root: Record<string, unknown>): Visit[] {
  const list = root['history']
  if (!Array.isArray(list)) return []
  const found: Visit[] = []
  for (const item of list.slice(0, MAX_VISITS)) {
    const entry = (item ?? {}) as Record<string, unknown>
    const { url, title, profileId, at } = entry
    if (typeof url !== 'string' || typeof profileId !== 'string' || !profileId) continue
    const clean = historyUrl(url)
    if (!clean) continue
    const visit: Visit = { url: clean, title: typeof title === 'string' ? cut(title.trim()) : '', profileId }
    // Above this no date exists.
    if (typeof at === 'number' && at > 0 && at <= 8.64e15) visit.at = at
    found.push(visit)
  }
  return found
}
