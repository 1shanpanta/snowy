import { readFileSync } from 'node:fs'

/** What the user stopped. It holds until the user presses Resume, also after a restart. */
export type Stops = { paused: boolean; clients: string[] }

/** A missing file means nothing is stopped. A file that cannot be read or understood means everything is. */
export function loadStops(path: string): Stops {
  try {
    const { paused, clients } = JSON.parse(readFileSync(path, 'utf8')) as Stops
    if (typeof paused === 'boolean' && Array.isArray(clients)) return { paused, clients }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { paused: false, clients: [] }
  }
  return { paused: true, clients: [] }
}
