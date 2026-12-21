export const NEW_TAB_URL = 'https://www.perplexity.ai'

/** The search for typed text. Shift+Enter in the address bar uses Google instead. */
export const SEARCH = 'https://www.perplexity.ai/search?q='
const GOOGLE_SEARCH = 'https://www.google.com/search?q='
const HOSTLIKE = /^(localhost|[\w-]+(\.[\w-]+)+)(:\d+)?([/?#].*)?$/i

/** Turns address-bar text into a loadable URL. Returns null for blocked schemes. */
export function toUrl(input: string): string | null {
  const text = input.trim()
  if (!text) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^localhost:\d/i.test(text)) {
    try {
      const url = new URL(text)
      return ['http:', 'https:', 'file:'].includes(url.protocol) ? url.href : null
    } catch {
      return null
    }
  }
  if (!/\s/.test(text) && HOSTLIKE.test(text)) {
    return /^localhost/i.test(text) ? `http://${text}` : `https://${text}`
  }
  return SEARCH + encodeURIComponent(text)
}

/** The text as a Google search when it would be a search. An address or a URL is left as it is. */
export function googleSearch(input: string): string {
  return toUrl(input)?.startsWith(SEARCH) ? GOOGLE_SEARCH + encodeURIComponent(input.trim()) : input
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
      return url.href.replace(/\/$/, '')
    } catch {
      return value
    }
  }
  return norm(a) === norm(b)
}
