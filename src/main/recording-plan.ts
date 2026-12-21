import { join } from 'node:path'
import { RECORD_FPS, RECORD_MAX_BYTES, RECORD_MAX_MS } from '../shared/recording'
import { safeFileName } from './downloads-plan'

const FRAME_MS = 1000 / RECORD_FPS

/** Recordings save in a folder inside the downloads folder, so the Files panel lists them. */
export const recordingsDir = (downloads: string): string => join(downloads, 'Recordings')

/**
 * The wait until the next frame slot. Slots sit on a fixed grid from the start, so a slow
 * capture skips a slot and never shifts the ones after it.
 */
export const delayToNextFrame = (startedAt: number, now: number): number =>
  FRAME_MS - (Math.max(0, now - startedAt) % FRAME_MS)

/** A frame size with a width at most `maxWidth`. The same shape, and both sides even for the encoder. */
export function scaledSize(width: number, height: number, maxWidth: number): { width: number; height: number } {
  const scale = Math.min(1, maxWidth / width)
  const even = (value: number) => Math.max(2, Math.round((value * scale) / 2) * 2)
  return { width: even(width), height: even(height) }
}

/** Why a recording must end now, or null to go on. */
export function limitReached(elapsedMs: number, bytes: number): 'time' | 'size' | null {
  if (elapsedMs >= RECORD_MAX_MS) return 'time'
  return bytes >= RECORD_MAX_BYTES ? 'size' : null
}

/** The host name of the page, or `tab` for a page with none, such as a file or a blank page. */
export function hostLabel(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '')
    return host ? safeFileName(host) : 'tab'
  } catch {
    return 'tab'
  }
}

/** `<host>-YYYYMMDD-HHMMSS.webm`, in local time. */
export function recordingName(host: string, at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  const day = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}`
  const time = `${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`
  return `${host}-${day}-${time}.webm`
}
