export const NEW_TAB_URL = 'https://www.perplexity.ai'

/** The search for typed text. Shift+Enter in the address bar uses Google instead. */
export const SEARCH = 'https://www.perplexity.ai/search?q='
const GOOGLE_SEARCH = 'https://www.google.com/search?q='
const HOSTLIKE = /^(localhost|\[[\da-f:.]+\]|[\p{L}\p{M}\p{N}_-]+(\.[\p{L}\p{M}\p{N}_-]+)+)(:\d+)?([/?#].*)?$/iu
const IP_ADDRESS = /^(\d{1,3}(\.\d{1,3}){3}|\[.+\])$/

/** Turns address-bar text into a loadable URL. Returns null for blocked schemes. */
export function toUrl(input: string): string | null {
  const text = input.trim()
  if (!text) return null
  if (/^(javascript|data):/i.test(text)) return null
  // A file tab shows its plain path, so a path is a file and never goes to a search site.
  if (/^\/(?!\/)/.test(text)) return new URL(`file://${text.replace(/[%?#]/g, encodeURIComponent)}`).href
  // Before the scheme check, because `host:port` also looks like a scheme.
  // A decimal number also parses as a short IPv4 address, so it is left out here.
  const host = /\s/.test(text) || /^\d+\.\d+$/.test(text) ? undefined : HOSTLIKE.exec(text)?.[1]
  if (host) {
    const plain = host.toLowerCase() === 'localhost' || IP_ADDRESS.test(host)
    const address = `${plain ? 'http' : 'https'}://${text}`
    if (URL.canParse(address)) return address
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(text) && (/^(https?|file):/i.test(text) || !/\s/.test(text))) {
    try {
      const url = new URL(text)
      return ['http:', 'https:', 'file:'].includes(url.protocol) ? url.href : null
    } catch {
      return null
    }
  }
  return SEARCH + encodeURIComponent(text)
}

/** The text as a Google search when it is a search or a search address. Any other address is left as it is. */
export function googleSearch(input: string): string {
  const url = toUrl(input)
  if (!url?.startsWith(SEARCH)) return input
  return GOOGLE_SEARCH + encodeURIComponent(new URL(url).searchParams.get('q') ?? '')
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

/** Two URLs count as the same page when only the hash, a trailing slash or a leading www differs. */
export function sameUrl(a: string, b: string): boolean {
  const norm = (value: string) => {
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
  return norm(a) === norm(b)
}
