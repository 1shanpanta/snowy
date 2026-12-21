/** A newer release of snowy. `url` is its page on GitHub. */
export type UpdateInfo = { version: string; url: string }

/** The releases are on this repository. Only a page below this address is ever opened for an update. */
export const RELEASES_API = 'https://api.github.com/repos/1shanpanta/snowy/releases/latest'
export const RELEASES_PAGE = 'https://github.com/1shanpanta/snowy/releases/'

const VERSION = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/

function parts(text: string): [number, number, number] | null {
  const match = VERSION.exec(text.trim())
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

/** True when `latest` is a higher x.y.z than `current`. A tag that is not x.y.z (a pre-release, for example) is never newer. */
export function isNewer(latest: string, current: string): boolean {
  const a = parts(latest)
  const b = parts(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) {
    if (a[i]! !== b[i]!) return a[i]! > b[i]!
  }
  return false
}

/** The update to offer from the body of GitHub's latest-release answer, or null when there is none to offer. */
export function parseLatestRelease(body: unknown, current: string): UpdateInfo | null {
  if (typeof body !== 'object' || body === null) return null
  const release = body as { tag_name?: unknown; html_url?: unknown; draft?: unknown; prerelease?: unknown }
  if (release.draft === true || release.prerelease === true) return null
  const { tag_name: tag, html_url: url } = release
  if (typeof tag !== 'string' || typeof url !== 'string') return null
  if (!url.startsWith(RELEASES_PAGE) || !isNewer(tag, current)) return null
  return { version: tag.replace(/^v/, ''), url }
}
