export type FrameStats = { fps: number; latencyMs: number }

export type StreamClock = {
  now(): number
  /** Resolves after `ms`, or at once when the signal aborts. */
  wait(ms: number, signal: AbortSignal): Promise<void>
}

const realClock: StreamClock = {
  now: Date.now,
  wait: (ms, signal) =>
    new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      signal.addEventListener('abort', done, { once: true })
    })
}

/** The most frames per second a stream asks for. A capture is a process spawn, so more costs a lot for little. */
const TARGET_MS = 100
const FPS_WINDOW = 10
const BACKOFF_START_MS = 250
const BACKOFF_MAX_MS = 3_000

/** Frames per second from the finish times of the last frames. */
export function measureFps(finishedAt: number[]): number {
  const first = finishedAt[0]
  const last = finishedAt.at(-1)
  if (first === undefined || last === undefined || last <= first) return 0
  return ((finishedAt.length - 1) * 1000) / (last - first)
}

/** How long to rest after a capture: up to the target gap, and never less than a quarter of the capture time. */
export function restAfter(latencyMs: number): number {
  return Math.max(TARGET_MS - latencyMs, latencyMs / 4)
}

export const backoff = (failures: number): number => Math.min(BACKOFF_START_MS * 2 ** (failures - 1), BACKOFF_MAX_MS)

/**
 * Captures one frame after another. It waits for a capture to finish before it plans the next, so
 * captures never overlap and a slow device slows the loop instead of piling up work.
 */
export class FrameStream<T> {
  private run: AbortController | null = null

  constructor(
    private capture: () => Promise<T>,
    private onFrame: (frame: T, stats: FrameStats) => void,
    private onError: (error: unknown) => void,
    private clock: StreamClock = realClock
  ) {}

  start(): void {
    if (this.run) return
    this.run = new AbortController()
    void this.loop(this.run.signal)
  }

  /** A capture that is still running finishes, and its frame is dropped. */
  stop(): void {
    this.run?.abort()
    this.run = null
  }

  private async loop(signal: AbortSignal): Promise<void> {
    const finished: number[] = []
    let failures = 0
    while (!signal.aborted) {
      const began = this.clock.now()
      const result = await this.capture().then(
        (frame) => ({ ok: true as const, frame }),
        (error: unknown) => ({ ok: false as const, error })
      )
      if (signal.aborted) return
      let rest: number
      if (result.ok) {
        const end = this.clock.now()
        finished.push(end)
        if (finished.length > FPS_WINDOW) finished.shift()
        failures = 0
        rest = restAfter(end - began)
        this.onFrame(result.frame, { fps: measureFps(finished), latencyMs: end - began })
      } else {
        failures += 1
        rest = backoff(failures)
        this.onError(result.error)
      }
      await this.clock.wait(rest, signal)
    }
  }
}
