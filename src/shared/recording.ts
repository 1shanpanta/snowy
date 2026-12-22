/** The limits of one tab recording. Main enforces them, and the encoder page uses the bitrate. */
export const RECORD_FPS = 8
export const RECORD_MAX_WIDTH = 720
export const RECORD_MAX_MS = 120_000
export const RECORD_MAX_BYTES = 20 * 1024 * 1024
export const RECORD_BITRATE = 250_000

/** The recording that runs now. `seconds` is the elapsed whole seconds, for the toolbar. */
export type Recording = { tabId: string; seconds: number }

/** What a player needs to know of the H.264 stream. `avcC` is its decoder configuration record. */
export type VideoFormat = { width: number; height: number; avcC: Uint8Array }

/** One encoded frame. `atMs` counts from the start of the recording. `key` marks a frame a player can start at. */
export type VideoSample = { data: Uint8Array; atMs: number; key: boolean }

/** What the hidden encoder page may call. It only receives frames and sends back the H.264 stream. */
export type RecorderApi = {
  /** A frame as JPEG bytes. `width` and `height` are its size in pixels, `atMs` the time it was taken. */
  onFrame(cb: (jpeg: Uint8Array<ArrayBuffer>, width: number, height: number, atMs: number) => void): void
  onStop(cb: () => void): void
  /** Comes once, before the first sample. */
  format(format: VideoFormat): void
  /** The next encoded frame, in order. */
  sample(sample: VideoSample): void
  /** All samples are sent. */
  finished(): void
  /** The encoder cannot go on. */
  failed(message: string): void
}

/** The largest rectangle of the source's shape that fits the target, centered. */
export function fitInside(
  source: { width: number; height: number },
  target: { width: number; height: number }
): { x: number; y: number; width: number; height: number } {
  const scale = Math.min(target.width / source.width, target.height / source.height)
  const width = source.width * scale
  const height = source.height * scale
  return { x: (target.width - width) / 2, y: (target.height - height) / 2, width, height }
}

/** `m:ss`, for the elapsed time on the toolbar button. */
export function formatElapsed(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
