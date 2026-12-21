import { describe, expect, it } from 'vitest'
import { backoff, FrameStream, measureFps, restAfter, type FrameStats, type StreamClock } from './frames'

/** A clock the test moves by hand. A wait advances it and resolves at once. */
class FakeClock implements StreamClock {
  time = 0
  waits: number[] = []
  now = () => this.time
  wait = (ms: number, signal: AbortSignal) => {
    if (signal.aborted) return Promise.resolve()
    this.waits.push(ms)
    this.time += ms
    return Promise.resolve()
  }
}

describe('measureFps', () => {
  it('counts the gaps between finishes', () => {
    expect(measureFps([0, 100, 200, 300])).toBe(10)
    expect(measureFps([0, 500])).toBe(2)
  })

  it('is zero before two frames exist', () => {
    expect(measureFps([])).toBe(0)
    expect(measureFps([40])).toBe(0)
  })
})

describe('pacing', () => {
  it('rests up to the target gap after a fast capture', () => {
    expect(restAfter(30)).toBe(70)
  })

  it('rests a quarter of the capture time after a slow one, so the device keeps some air', () => {
    expect(restAfter(400)).toBe(100)
  })

  it('doubles the wait after each failure up to a ceiling', () => {
    expect([1, 2, 3, 10].map(backoff)).toEqual([250, 500, 1000, 3000])
  })
})

describe('FrameStream', () => {
  /** Runs a stream until `frames` frames arrive, with each capture taking `capture(n)` ms of clock time. */
  async function runFor(frames: number, clock: FakeClock, capture: (n: number) => number | Error) {
    const stats: FrameStats[] = []
    const errors: unknown[] = []
    let count = 0
    let active = 0
    let overlapped = false
    const done = new Promise<void>((resolve) => {
      const stream: FrameStream<number> = new FrameStream<number>(
        async () => {
          active += 1
          if (active > 1) overlapped = true
          const n = count++
          const outcome = capture(n)
          await Promise.resolve()
          active -= 1
          if (outcome instanceof Error) throw outcome
          clock.time += outcome
          return n
        },
        (_frame, s) => {
          stats.push(s)
          if (stats.length >= frames) {
            stream.stop()
            resolve()
          }
        },
        (error) => {
          errors.push(error)
          if (errors.length >= 3) {
            stream.stop()
            resolve()
          }
        },
        clock
      )
      stream.start()
    })
    await done
    return { stats, errors, overlapped, captures: count }
  }

  it('reports the latency of each frame and the measured rate', async () => {
    const { stats } = await runFor(6, new FakeClock(), () => 50)
    expect(stats.every((s) => s.latencyMs === 50)).toBe(true)
    expect(stats.at(-1)?.fps).toBeCloseTo(10)
  })

  it('slows down when the device is slow, instead of queueing captures', async () => {
    const clock = new FakeClock()
    const { stats, overlapped } = await runFor(6, clock, () => 400)
    expect(overlapped).toBe(false)
    expect(stats.at(-1)?.fps).toBeCloseTo(2)
    expect(clock.waits.every((ms) => ms === 100)).toBe(true)
  })

  it('backs off after each failure in a row', async () => {
    const clock = new FakeClock()
    const outcomes = [new Error('a'), new Error('b'), 20]
    const result = await runFor(1, clock, (n) => outcomes[n] ?? 20)
    expect(result.errors).toHaveLength(2)
    expect(clock.waits.slice(0, 2)).toEqual([250, 500])
  })

  it('starts the backoff over after a good frame', async () => {
    const clock = new FakeClock()
    const outcomes = [new Error('a'), 20, new Error('b'), 20]
    await runFor(2, clock, (n) => outcomes[n] ?? 20)
    expect(clock.waits).toEqual([250, 80, 250])
  })

  it('drops a frame that finishes after stop, and starts no more captures', async () => {
    const clock = new FakeClock()
    const seen: number[] = []
    let release: (value: number) => void = () => undefined
    const stream = new FrameStream<number>(
      () => new Promise<number>((resolve) => (release = resolve)),
      (frame) => seen.push(frame),
      () => undefined,
      clock
    )
    stream.start()
    stream.stop()
    release(1)
    await Promise.resolve()
    await Promise.resolve()
    expect(seen).toEqual([])
    expect(clock.waits).toEqual([])
  })

  it('ignores a second start while it runs', async () => {
    let captures = 0
    let release: (value: number) => void = () => undefined
    const stream = new FrameStream<number>(
      () => {
        captures += 1
        return new Promise<number>((resolve) => (release = resolve))
      },
      () => undefined,
      () => undefined,
      new FakeClock()
    )
    stream.start()
    stream.start()
    expect(captures).toBe(1)
    stream.stop()
    release(0)
  })
})
