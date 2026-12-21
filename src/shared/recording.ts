/** The limits of one tab recording. Main enforces them, and the encoder page uses the bitrate. */
export const RECORD_FPS = 8
export const RECORD_MAX_WIDTH = 720
export const RECORD_MAX_MS = 120_000
export const RECORD_MAX_BYTES = 20 * 1024 * 1024
export const RECORD_BITRATE = 250_000

/** The recording that runs now. `seconds` is the elapsed whole seconds, for the toolbar. */
export type Recording = { tabId: string; seconds: number }

/** What the hidden encoder page may call. It only receives frames and sends back the WebM bytes. */
export type RecorderApi = {
  /** A frame as JPEG bytes. `width` and `height` are its size in pixels. */
  onFrame(cb: (jpeg: Uint8Array<ArrayBuffer>, width: number, height: number) => void): void
  onStop(cb: () => void): void
  /** The next piece of the WebM file, in order. */
  chunk(data: Uint8Array): void
  /** All chunks are sent. */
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
