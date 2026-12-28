export const NEW_TAB_URL = 'https://www.perplexity.ai'

/** The search for typed text. Shift+Enter in the address bar uses Google instead. */
export const SEARCH = 'https://www.perplexity.ai/search?q='
const GOOGLE_SEARCH = 'https://www.google.com/search?q='
const HOSTLIKE = /^(localhost|\[[\da-f:.]+\]|[\p{L}\p{M}\p{N}_-]+(\.[\p{L}\p{M}\p{N}_-]+)+)(:\d+)?([/?#].*)?$/iu
const IP_ADDRESS = /^(\d{1,3}(\.\d{1,3}){3}|\[.+\])$/
/** An address snowy does not open. Other words with a colon, such as `std::vector` or `site:a.com`, are a search. */
const OTHER_SCHEME = /^([a-z][a-z0-9+.-]*:\/\/|(about|blob|facetime|mailto|sms|tel|vbscript|view-source):)\S*$/i

/** A page can cut an emoji in half, and encodeURIComponent throws for the half that is left. */
export const searchUrl = (text: string): string => SEARCH + encodeURIComponent(text.replace(/\p{Surrogate}/gu, '\uFFFD'))

/** Turns address-bar text into a loadable URL. Returns null for blocked schemes. */
export function toUrl(input: string): string | null {
  const text = input.trim()
  if (!text) return null
  if (/^(javascript|data):/i.test(text)) return null
  // A file tab shows its plain path, so a path is a file and never goes to a search site.
  if (/^\/(?!\/)/.test(text)) return new URL(`file://${text.replace(/[%?#]/g, encodeURIComponent)}`).href
  // Before the scheme check, because `host:port` also looks like a scheme.
  // A decimal or version number also parses as a short IPv4 address, so it is left out here.
  const host = /\s/.test(text) || /^\d+(\.\d+){1,2}$/.test(text) ? undefined : HOSTLIKE.exec(text)?.[1]
  if (host) {
    const plain = host.toLowerCase() === 'localhost' || IP_ADDRESS.test(host)
    const address = `${plain ? 'http' : 'https'}://${text}`
    if (URL.canParse(address)) return address
  } else if (/^(https?|file):/i.test(text)) {
    return URL.canParse(text) ? new URL(text).href : null
  } else if (OTHER_SCHEME.test(text)) {
    return null
  }
  return searchUrl(text)
}

/** The text as a Google search when it is a search or a search address. Any other address is left as it is. */
export function googleSearch(input: string): string {
  const url = toUrl(input)
  if (!url?.startsWith(SEARCH)) return input
  return GOOGLE_SEARCH + encodeURIComponent(new URL(url).searchParams.get('q') ?? '')
}

/** False for a blank or `blob:` page. It lives only as long as its tab, so nothing can load it again. */
export const canLoadAgain = (url: string): boolean => /^(https?|file):/i.test(url)

/** A tab of View Source. Typed text and pages cannot open one, and no agent gets it. */
export const isViewSource = (url: string): boolean => /^view-source:/i.test(url)

/** The address without a name and password, for all that is kept, shown or given to an agent. */
export function withoutLogin(address: string): string {
  if (!URL.canParse(address)) return address
  const url = new URL(address)
  if (!url.username && !url.password) return address
  url.username = ''
  url.password = ''
  return url.href
}

/** The normalized URL when the text is a full http or https URL, else null. */
export function httpUrl(input: string): string | null {
  try {
    const url = new URL(input)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** One text for all the addresses that sameUrl counts as the same page. */
export function pageKey(value: string): string {
  try {
    const url = new URL(value)
    url.hash = ''
    url.hostname = url.hostname.replace(/^www\./, '')
    // Only the path: a slash at the end of a query value is part of the value.
    url.pathname = url.pathname.replace(/\/$/, '')
    return url.href
  } catch {
    return value
  }
}

/** Two URLs count as the same page when only the hash, a trailing slash or a leading www differs. */
export const sameUrl = (a: string, b: string): boolean => pageKey(a) === pageKey(b)

/** A hash that names a page, such as #/inbox. sameUrl drops every hash, so this keeps two routes apart. */
export const hashRoute = (url: string): string => /#[!/].*/.exec(url)?.[0] ?? ''
