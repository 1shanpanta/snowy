import { ToolError } from './tool-error'

const MINUTE_MS = 60_000

type Limits = { perMinute: number; minGapMs: number; maxGapMs: number }

const NORMAL: Limits = { perMinute: 30, minGapMs: 300, maxGapMs: 900 }
const GUARDED: Limits = { perMinute: 8, minGapMs: 1_500, maxGapMs: 4_000 }

export type PacerClock = {
  now(): number
  random(): number
  sleep(ms: number): Promise<void>
}

const realClock: PacerClock = {
  now: Date.now,
  random: Math.random,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * One per client. Spaces clicks and typing on a site by a random pause, so they do not land at a
 * machine rhythm, and refuses a burst above the per-minute cap. Guarded sites get stricter limits.
 */
export class Pacer {
  private times = new Map<string, number[]>()
  private queue = new Map<string, Promise<void>>()

  constructor(private clock: PacerClock = realClock) {}

  /** Resolves when the action may run. Throws a ToolError when the site is over its cap. */
  pace(site: string, guarded: boolean): Promise<void> {
    const run = (this.queue.get(site) ?? Promise.resolve()).then(() => this.step(site, guarded))
    this.queue.set(
      site,
      run.catch(() => undefined)
    )
    return run
  }

  private async step(site: string, guarded: boolean): Promise<void> {
    const limits = guarded ? GUARDED : NORMAL
    const recent = (this.times.get(site) ?? []).filter((t) => this.clock.now() - t < MINUTE_MS)
    if (recent.length >= limits.perMinute) {
      const [oldest = 0] = recent
      const wait = Math.ceil((MINUTE_MS - (this.clock.now() - oldest)) / 1000)
      throw new ToolError(`Too many actions on ${site}. Wait ${wait} seconds, then try again.`)
    }
    const last = recent.at(-1)
    if (last !== undefined) {
      const gap = limits.minGapMs + this.clock.random() * (limits.maxGapMs - limits.minGapMs)
      const remaining = gap - (this.clock.now() - last)
      if (remaining > 0) await this.clock.sleep(remaining)
    }
    this.times.set(site, [...recent, this.clock.now()])
  }
}
