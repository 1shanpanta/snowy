import { localPort } from '../../shared/local'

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

type Kind = 'bank or payment' | 'health' | 'government' | 'password manager'

/** Sites with money, health or identity data. An agent needs the user's yes to open or read one. */
const SENSITIVE: { kind: Kind; domains: string[] }[] = [
  {
    kind: 'bank or payment',
    domains: [
      'paypal.com', 'venmo.com', 'cash.app', 'wise.com', 'revolut.com', 'monzo.com', 'n26.com', 'starlingbank.com',
      'chase.com', 'bankofamerica.com', 'wellsfargo.com', 'citi.com', 'citibank.com', 'capitalone.com',
      'americanexpress.com', 'discover.com', 'usbank.com', 'pnc.com', 'ally.com', 'sofi.com', 'mercury.com', 'brex.com',
      'hsbc.com', 'hsbc.co.uk', 'barclays.co.uk', 'lloydsbank.co.uk', 'robinhood.com', 'fidelity.com', 'schwab.com',
      'vanguard.com', 'etrade.com', 'interactivebrokers.com', 'coinbase.com', 'kraken.com', 'binance.com'
    ]
  },
  { kind: 'health', domains: ['login.nhs.uk', 'service.nhs.uk'] },
  {
    kind: 'password manager',
    domains: [
      '1password.com', '1password.eu', '1password.ca', 'bitwarden.com', 'bitwarden.eu', 'lastpass.com', 'dashlane.com',
      'keepersecurity.com', 'keepersecurity.eu', 'nordpass.com', 'pass.proton.me', 'passwords.google.com'
    ]
  }
]

/** Public reference sites that agents read all day. */
const PUBLIC = [
  'nist.gov', 'nih.gov', 'nasa.gov', 'cdc.gov', 'noaa.gov', 'weather.gov', 'usgs.gov', 'census.gov', 'data.gov',
  'loc.gov', 'sec.gov', 'cisa.gov', 'www.gov.uk'
]

const under = (host: string, domain: string): boolean => host === domain || host.endsWith(`.${domain}`)

/** `site` is what one approval covers: the listed domain, or the exact host for a pattern. */
export type Sensitive = { site: string; kind: Kind }

export type SiteFacts = { host: string; guard: string | null; sensitive: Sensitive | null }

function sensitiveSite(host: string): Sensitive | null {
  for (const { kind, domains } of SENSITIVE) {
    const site = domains.find((domain) => under(host, domain))
    if (site) return { site, kind }
  }
  if (PUBLIC.some((domain) => under(host, domain))) return null
  const labels = host.split('.')
  const top = labels.at(-1) ?? ''
  const second = labels.at(-2) ?? ''
  if (top === 'bank' || labels.some((label) => ['banking', 'onlinebanking', 'ebanking', 'netbanking'].includes(label))) {
    return { site: host, kind: 'bank or payment' }
  }
  if (labels.some((label) => label.includes('mychart'))) return { site: host, kind: 'health' }
  const government =
    ['gov', 'mil'].includes(top) ||
    (top.length === 2 && ['gov', 'gob', 'gouv', 'mil'].includes(second)) ||
    (second === 'gc' && top === 'ca') ||
    (second === 'go' && ['jp', 'kr', 'id', 'th', 'ke', 'tz', 'ug', 'cr'].includes(top))
  return government ? { site: host, kind: 'government' } : null
}

/**
 * Whether an address hands its site more than the name of a page. A short path never counts: commit hashes
 * and document ids would ask all the time.
 */
export function carriesData(url: string): boolean {
  const { search, hash, username, password, pathname } = new URL(url)
  return Boolean(search || hash || username || password) || pathname.length > 200
}

/** The host of a page and what the site needs from the user. A URL that does not parse has no host. */
export function siteFacts(url: string): SiteFacts {
  let host = ''
  try {
    // A trailing dot names the same site.
    // A blob address has an empty hostname of its own.
    host = new URL(url.replace(/^blob:/i, '')).hostname.toLowerCase().replace(/\.+$/, '')
  } catch {
    return { host: '', guard: null, sensitive: null }
  }
  const match = GUARDED.find(({ domains }) => domains.some((d) => under(host, d)))
  const sensitive = localPort(url) === null ? sensitiveSite(host) : null
  return { host, guard: match?.label ?? null, sensitive }
}
