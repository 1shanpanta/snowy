import { describe, expect, it } from 'vitest'
import { Pacer, type PacerClock } from './pacer'
import { siteFacts } from './sites'

/** A clock where sleeping moves time forward, and random is fixed. */
function fakeClock(random = 0.5) {
  let time = 1_000_000
  const sleeps: number[] = []
  const clock: PacerClock = {
    now: () => time,
    random: () => random,
    sleep: async (ms) => {
      sleeps.push(ms)
      time += ms
    }
  }
  return { clock, sleeps, advance: (ms: number) => (time += ms) }
}

describe('Pacer', () => {
  it('lets the first action on a site run at once', async () => {
    const { clock, sleeps } = fakeClock()
    await new Pacer(clock).pace('example.com', false)
    expect(sleeps).toEqual([])
  })

  it('waits a random gap between two actions', async () => {
    const low = fakeClock(0)
    const lowPacer = new Pacer(low.clock)
    await lowPacer.pace('example.com', false)
    await lowPacer.pace('example.com', false)
    const high = fakeClock(1)
    const highPacer = new Pacer(high.clock)
    await highPacer.pace('example.com', false)
    await highPacer.pace('example.com', false)
    expect(low.sleeps).toEqual([300])
    expect(high.sleeps).toEqual([900])
  })

  it('counts time that already passed since the last action', async () => {
    const { clock, sleeps, advance } = fakeClock(0)
    const pacer = new Pacer(clock)
    await pacer.pace('example.com', false)
    advance(5_000)
    await pacer.pace('example.com', false)
    expect(sleeps).toEqual([])
  })

  it('refuses the action above the per-minute cap, then allows it after the minute', async () => {
    const { clock, advance } = fakeClock(0)
    const pacer = new Pacer(clock)
    for (let i = 0; i < 30; i++) await pacer.pace('example.com', false)
    await expect(pacer.pace('example.com', false)).rejects.toThrow(/Too many actions on example.com/)
    advance(61_000)
    await expect(pacer.pace('example.com', false)).resolves.toBeUndefined()
  })

  it('uses stricter limits on a guarded site', async () => {
    const { clock } = fakeClock(0)
    const pacer = new Pacer(clock)
    for (let i = 0; i < 8; i++) await pacer.pace('instagram.com', true)
    await expect(pacer.pace('instagram.com', true)).rejects.toThrow(/Too many/)
  })

  it('keeps sites apart', async () => {
    const { clock, sleeps } = fakeClock(0)
    const pacer = new Pacer(clock)
    await pacer.pace('a.com', false)
    await pacer.pace('b.com', false)
    expect(sleeps).toEqual([])
  })

  it('spaces two actions that start together', async () => {
    const { clock, sleeps } = fakeClock(0)
    const pacer = new Pacer(clock)
    await Promise.all([pacer.pace('example.com', false), pacer.pace('example.com', false)])
    expect(sleeps).toEqual([300])
  })
})

describe('siteFacts', () => {
  it('names a guarded site and its subdomains', () => {
    expect(siteFacts('https://www.instagram.com/p/1').guard).toBe('Instagram')
    expect(siteFacts('https://x.com/home').guard).toBe('X')
    expect(siteFacts('https://accounts.google.com/signin').guard).toBe('Google account')
    expect(siteFacts('https://appleid.apple.com/').guard).toBe('Apple ID')
  })

  it('does not guard look-alike hosts or ordinary Google pages', () => {
    expect(siteFacts('https://notx.com/').guard).toBeNull()
    expect(siteFacts('https://instagram.com.evil.example/').guard).toBeNull()
    expect(siteFacts('https://www.google.com/search?q=a').guard).toBeNull()
  })

  it('returns no host for text that is not a URL', () => {
    expect(siteFacts('not a url')).toEqual({ host: '', guard: null })
  })
})
