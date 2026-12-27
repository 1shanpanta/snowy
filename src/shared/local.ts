import type { LocalSource, Tab } from './types'

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const DEFAULT_PORT: Record<string, number> = { 'http:': 80, 'https:': 443 }

/** The port of a page on this machine, or null for any other address. */
export function localPort(url: string): number | null {
  try {
    const { protocol, hostname, port } = new URL(url)
    const fallback = DEFAULT_PORT[protocol]
    if (fallback === undefined || !LOOPBACK.has(hostname)) return null
    return port ? Number(port) : fallback
  } catch {
    return null
  }
}

export const sameSource = (a: LocalSource | null, b: LocalSource | null): boolean =>
  a?.repo === b?.repo && a?.branch === b?.branch

/**
 * The local servers that only this group shows: one for each port, where a tab of the group has a repo
 * label and no tab outside the group is on that port. A pinned tab stays open, so it counts as outside.
 */
export function groupServers(tabs: Tab[], groupId: string): { port: number; source: LocalSource }[] {
  const inside = (tab: Tab) => tab.groupId === groupId && !tab.pinned
  const outside = new Set(tabs.filter((tab) => !inside(tab)).map((tab) => localPort(tab.url)))
  const found = new Map<number, LocalSource>()
  for (const tab of tabs) {
    const port = localPort(tab.url)
    if (inside(tab) && tab.source && port !== null && !outside.has(port)) found.set(port, tab.source)
  }
  return [...found].map(([port, source]) => ({ port, source }))
}

/** One line of the question about servers: `:3000 shop main`. */
export const serverLine = (port: number, source: LocalSource): string =>
  [`:${port}`, source.repo, source.branch].filter(Boolean).join(' ')

/** The text a sidebar row shows after the title: `:3000`, then the repo and branch when known. */
export const localLabel = (port: number, source: LocalSource | null): string =>
  [`:${port}`, source?.repo, source?.branch].filter(Boolean).join(' · ')
