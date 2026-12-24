export type DownloadState = 'running' | 'paused' | 'done' | 'failed' | 'cancelled'

/** One row of the downloads list. It has no path: the window sends the id, and main knows the file. */
export type DownloadEntry = {
  id: number
  name: string
  state: DownloadState
  received: number
  /** 0 when the server did not say the size. */
  total: number
  /** The agent whose tab asked for it, or null for the user. */
  by: string | null
  canRetry: boolean
  /** A retry that the server has not answered yet. There is nothing to pause. */
  waiting?: true
}

export const DOWNLOAD_ACTIONS = ['pause', 'resume', 'cancel', 'retry', 'open', 'reveal', 'remove'] as const
export type DownloadAction = (typeof DOWNLOAD_ACTIONS)[number]

const UNITS = ['bytes', 'KB', 'MB', 'GB'] as const

/** Steps of 1000, as Finder counts. */
function unitOf(bytes: number): number {
  let unit = 0
  while (unit < UNITS.length - 1 && bytes >= 1000 ** (unit + 1)) unit++
  return unit
}

const inUnit = (bytes: number, unit: number): string => {
  const value = bytes / 1000 ** unit
  return String(value < 10 && unit > 0 ? Math.round(value * 10) / 10 : Math.round(value))
}

/** "80 MB", or "12 of 80 MB" while the file is not whole and its size is known. */
export function sizeText({ state, received, total, waiting }: DownloadEntry): string {
  if (waiting) return 'Starting'
  if (state === 'done') return `${inUnit(received, unitOf(received))} ${UNITS[unitOf(received)]}`
  const unit = unitOf(total || received)
  const size = total ? `${inUnit(received, unit)} of ${inUnit(total, unit)}` : inUnit(received, unit)
  return `${size} ${UNITS[unit]}`
}

/** The share of the known bytes that arrived, from 0 to 1, or null when no running download has a size. */
export function progressOf(list: DownloadEntry[]): number | null {
  const sized = list.filter((entry) => entry.state === 'running' && entry.total > 0)
  if (sized.length === 0) return null
  const sum = (key: 'received' | 'total') => sized.reduce((all, entry) => all + entry[key], 0)
  return Math.min(1, sum('received') / sum('total'))
}
