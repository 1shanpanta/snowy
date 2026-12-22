/** Sites that ban accounts for automated clicks. An agent may read them, but each write needs its own approval. */
const GUARDED: { label: string; domains: string[] }[] = [
  { label: 'Instagram', domains: ['instagram.com'] },
  { label: 'TikTok', domains: ['tiktok.com'] },
  { label: 'X', domains: ['x.com', 'twitter.com'] },
  { label: 'Meta', domains: ['facebook.com', 'messenger.com', 'threads.net', 'threads.com', 'whatsapp.com'] },
  { label: 'LinkedIn', domains: ['linkedin.com'] },
  { label: 'Google account', domains: ['accounts.google.com', 'myaccount.google.com'] },
  { label: 'Apple ID', domains: ['appleid.apple.com', 'account.apple.com', 'idmsa.apple.com'] }
]

export type SiteFacts = { host: string; guard: string | null }

/**
 * Whether an address hands its site more than the name of a page. A short path never counts: commit hashes
 * and document ids would ask all the time.
 */
export function carriesData(url: string): boolean {
  const { search, hash, username, password, pathname } = new URL(url)
  return Boolean(search || hash || username || password) || pathname.length > 200
}

/** The host of a page and, when the site is guarded, its name. A URL that does not parse has no host. */
export function siteFacts(url: string): SiteFacts {
  let host = ''
  try {
    // A trailing dot names the same site.
    host = new URL(url).hostname.toLowerCase().replace(/\.+$/, '')
  } catch {
    return { host: '', guard: null }
  }
  const match = GUARDED.find(({ domains }) => domains.some((d) => host === d || host.endsWith(`.${d}`)))
  return { host, guard: match?.label ?? null }
}
