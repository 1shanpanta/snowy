/** A link address in two parts, so a narrow box can keep the host in view. */
export type LinkParts = { site: string; rest: string }

/** An address can be megabytes long. No box shows as much as these two ends of it. */
const END = 300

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
  return { site, rest: rest.length > END * 2 ? rest.slice(0, END) + rest.slice(-END) : rest }
}

/** The largest count up to `max` that passes, or -1. */
function largest(max: number, passes: (count: number) => boolean): number {
  let low = -1
  let high = max
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (passes(middle)) low = middle
    else high = middle - 1
  }
  return low
}

/** The site of a notice, cut at its start, so the words after it always fit. The end says whose site it is. */
export function fitSite(site: string, fits: (site: string) => boolean): string {
  if (fits(site)) return site
  const end = (count: number) => `…${site.slice(site.length - count)}`
  return end(Math.max(largest(site.length - 1, (count) => fits(end(count))), 0))
}

/**
 * Cuts an address to its box with one ellipsis. It takes the middle of the rest, so the start of the
 * path and the end stay. A host that is wider than the box loses its start, and then nothing follows it.
 */
export function fitAddress({ site, rest }: LinkParts, fits: (text: string) => boolean): LinkParts {
  if (fits(site + rest)) return { site, rest }
  const cut = (keep: number) => `${rest.slice(0, Math.ceil(keep / 2))}…${rest.slice(rest.length - Math.floor(keep / 2))}`
  const keep = largest(rest.length - 1, (count) => fits(site + cut(count)))
  if (keep >= 0) return { site, rest: cut(keep) }
  return { site: fitSite(site, fits), rest: '' }
}
