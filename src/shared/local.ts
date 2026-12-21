import type { LocalSource } from './types'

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

/** The text a sidebar row shows after the title: `:3000`, then the repo and branch when known. */
export const localLabel = (port: number, source: LocalSource | null): string =>
  [`:${port}`, source?.repo, source?.branch].filter(Boolean).join(' · ')
