/** A link address in three parts, so a narrow box cuts the middle and the host stays in view. */
export type LinkParts = { site: string; path: string; tail: string }

const TAIL = 24
/** An address can be megabytes long. No box shows more than this. */
const PATH_LIMIT = 300

/** The address comes from the page. A user name or password goes, and so does anything that turns text around. */
export function linkParts(url: string): LinkParts {
  let site = ''
  let rest = url
  const parsed = URL.canParse(url) ? new URL(url) : null
  if (parsed?.host) {
    site = `${parsed.protocol}//${parsed.host}`
    rest = `${parsed.pathname}${parsed.search}${parsed.hash}`
  }
  rest = rest.replace(/[\p{Cc}\p{Bidi_Control}]/gu, '')
  const cut = rest.length > TAIL * 2 ? rest.length - TAIL : rest.length
  return { site, path: rest.slice(0, Math.min(cut, PATH_LIMIT)), tail: rest.slice(cut) }
}
