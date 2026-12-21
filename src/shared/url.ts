export const NEW_TAB_URL = 'https://duckduckgo.com'

const SEARCH = 'https://duckduckgo.com/?q='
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
