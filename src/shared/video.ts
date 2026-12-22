const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.m4v'])

export const DEFAULT_FPS = 30
export const SPEEDS = [0.25, 0.5, 1, 1.5, 2]

/** True for a file the video viewer opens, judged by its extension. */
export function isVideoPath(path: string): boolean {
  const dot = path.lastIndexOf('.')
  return dot > path.lastIndexOf('/') + 1 && VIDEO_EXTENSIONS.has(path.slice(dot).toLowerCase())
}

const isFileUrl = (text: string): boolean => {
  try {
    return new URL(text).protocol === 'file:'
  } catch {
    return false
  }
}

/** The videos in the viewer address: `?a=<file url>` and an optional `&b=<file url>`. Null when it holds no valid video. */
export function viewerSources(search: string): { a: string; b: string | null } | null {
  const params = new URLSearchParams(search)
  const a = params.get('a')
  const b = params.get('b')
  if (!a || !isFileUrl(a) || (b !== null && !isFileUrl(b))) return null
  return { a, b }
}

/** The file name a viewer address points at, decoded for display. */
export function nameOfUrl(url: string): string {
  const last = new URL(url).pathname.split('/').pop() ?? ''
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

/**
 * The time to seek to for a step of `frames` frames (negative goes back). It lands in the middle of
 * the target frame, because a seek to an exact frame boundary can show the frame before it.
 */
export function stepTime(current: number, frames: number, fps: number, duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return current
  const last = Math.max(0, Math.ceil(duration * fps - 1e-6) - 1)
  const index = Math.floor(current * fps + 1e-6)
  const target = Math.min(Math.max(index + frames, 0), last)
  return Math.min((target + 0.5) / fps, duration)
}

/** What the browser reports for a frame it just showed. */
export type FrameInfo = { mediaTime: number; presentedFrames: number }

const WHOLE_RATES = [24, 25, 30, 50, 60, 120]
const ALL_RATES = [24000 / 1001, 30000 / 1001, 60000 / 1001, ...WHOLE_RATES]
const EXACT_S = 0.00001
/** WebM keeps frame times in whole milliseconds, so a 30 fps file has gaps of 33 and 34 ms. */
const ROUNDED_S = 0.0007

const rateNear = (rates: number[], gap: number, slack: number) => rates.find((rate) => Math.abs(1 / rate - gap) < slack)

/**
 * The frame rate from two frames shown one after the other, or null when they were not neighbours
 * (a frame was dropped, or a seek came between) or the rate is not plausible. A gap close to a
 * common rate gives that rate, so a rounded frame time does not move the frame count.
 */
export function estimateFps(prev: FrameInfo, next: FrameInfo): number | null {
  const delta = next.mediaTime - prev.mediaTime
  if (next.presentedFrames - prev.presentedFrames !== 1 || delta <= 0) return null
  const fps = rateNear(ALL_RATES, delta, EXACT_S) ?? rateNear(WHOLE_RATES, delta, ROUNDED_S) ?? 1 / delta
  return fps >= 5 && fps <= 240 ? fps : null
}

/** `m:ss.mmm` */
export function formatClock(seconds: number): string {
  // A live or unloaded video reports Infinity or NaN. Rounding first carries 59.9996 into the minutes.
  const ms = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds * 1000)) : 0
  const minutes = Math.floor(ms / 60_000)
  return `${minutes}:${((ms - minutes * 60_000) / 1000).toFixed(3).padStart(6, '0')}`
}
