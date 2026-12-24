import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { looksLikeSignin, signinUrl, waitForSignin, withoutQuery, type WaitOptions } from './signin'

describe('signinUrl', () => {
  it('flags a sign-in path word as a whole segment', () => {
    for (const url of [
      'https://example.com/login',
      'https://example.com/users/sign-in?next=/home',
      'https://accounts.example.com/signin/v2/identifier',
      'https://example.com/account/2fa/verify',
      'https://login.example.com/'
    ]) {
      expect(signinUrl(url), url).toBe(true)
    }
  })

  it('leaves a page that only contains the word alone', () => {
    for (const url of [
      'https://example.com/',
      'https://example.com/blog/how-to-login-faster',
      'https://example.com/author/jane',
      'https://example.com/loginfo',
      'about:blank',
      'not a url'
    ]) {
      expect(signinUrl(url), url).toBe(false)
    }
  })

  it('leaves the redirect back from a sign-in', () => {
    expect(signinUrl('https://example.com/auth/callback?code=abc')).toBe(false)
    expect(signinUrl('https://login.example.com/oauth/return')).toBe(false)
  })

  it('never judges the query string or the fragment', () => {
    expect(signinUrl('https://example.com/home?redirect=/login#/signin')).toBe(false)
  })
})

describe('withoutQuery', () => {
  it('drops the query and the fragment, which can hold a token', () => {
    expect(withoutQuery('https://example.com/cb?code=secret#token=abc')).toBe('https://example.com/cb')
  })
  it('drops a name and password', () => {
    expect(withoutQuery('https://ada:fake-pass@example.com/cb')).toBe('https://example.com/cb')
  })
  it('gives nothing for a string that is no URL', () => {
    expect(withoutQuery('nope')).toBe('')
  })
})

describe('looksLikeSignin', () => {
  it('trusts a visible password field on any URL', () => {
    expect(looksLikeSignin({ url: 'https://example.com/home', passwordField: true })).toBe(true)
  })
  it('falls back to the URL when the page has no password field', () => {
    expect(looksLikeSignin({ url: 'https://example.com/login', passwordField: false })).toBe(true)
    expect(looksLikeSignin({ url: 'https://example.com/home', passwordField: false })).toBe(false)
  })
})

/** A page whose wall state and navigation events the test controls. */
function fakePage(wall: boolean | null) {
  const events = new EventEmitter()
  const page = {
    wall,
    probes: 0,
    navigate: () => events.emit('change')
  }
  return {
    page,
    options(overrides: Partial<WaitOptions> = {}): WaitOptions {
      return {
        isWall: async () => {
          page.probes++
          return page.wall
        },
        onPageChange(cb) {
          events.on('change', cb)
          return () => events.off('change', cb)
        },
        released: new AbortController().signal,
        gone: new AbortController().signal,
        timeoutMs: 1000,
        recheckMs: 1000,
        ...overrides
      }
    },
    listeners: () => events.listenerCount('change')
  }
}

describe('waitForSignin', () => {
  it('returns at once when there is no wall', async () => {
    const { page, options } = fakePage(false)
    expect(await waitForSignin(options())).toBe('clear')
    expect(page.probes).toBe(1)
  })

  it('resumes after a navigation takes the wall away, without waiting for the recheck', async () => {
    const { page, options, listeners } = fakePage(true)
    const started = Date.now()
    const waiting = waitForSignin(options({ recheckMs: 5000, timeoutMs: 5000 }))
    setTimeout(() => {
      page.wall = false
      page.navigate()
    }, 20)
    expect(await waiting).toBe('signed-in')
    expect(Date.now() - started).toBeLessThan(1000)
    expect(listeners()).toBe(0)
  })

  it('keeps waiting while the page cannot be judged', async () => {
    const { page, options } = fakePage(true)
    const waiting = waitForSignin(options({ timeoutMs: 400, recheckMs: 5000 }))
    setTimeout(() => {
      page.wall = null
      page.navigate()
    }, 10)
    setTimeout(() => {
      page.wall = false
      page.navigate()
    }, 60)
    expect(await waiting).toBe('signed-in')
  })

  it('notices a form swapped in place, with no navigation, on the recheck', async () => {
    const { page, options } = fakePage(true)
    const waiting = waitForSignin(options({ recheckMs: 10, timeoutMs: 2000 }))
    setTimeout(() => (page.wall = false), 30)
    expect(await waiting).toBe('signed-in')
  })

  it('does not lose a change that lands while the page is being judged', async () => {
    const { page, options } = fakePage(true)
    let first = true
    const waiting = waitForSignin(
      options({
        recheckMs: 5000,
        timeoutMs: 5000,
        isWall: async () => {
          if (first) {
            first = false
            return true
          }
          return page.wall
        }
      })
    )
    // The navigation fires before the loop has gone to sleep for the first time.
    page.wall = false
    page.navigate()
    expect(await Promise.race([waiting, new Promise((r) => setTimeout(() => r('slow'), 1000))])).toBe('signed-in')
  })

  it('stops with a timeout when the wall stays, so a wrong guess never blocks for good', async () => {
    const { options, listeners } = fakePage(true)
    expect(await waitForSignin(options({ timeoutMs: 60, recheckMs: 20 }))).toBe('timeout')
    expect(listeners()).toBe(0)
  })

  it('continues when the user says so', async () => {
    const { options } = fakePage(true)
    const released = new AbortController()
    const waiting = waitForSignin(options({ released: released.signal }))
    setTimeout(() => released.abort(), 20)
    expect(await waiting).toBe('continued')
  })

  it('ends at its timeout when the page check never answers', async () => {
    const { options } = fakePage(true)
    const hung = () => new Promise<boolean>(() => undefined)
    expect(await waitForSignin(options({ isWall: hung, timeoutMs: 50 }))).toBe('timeout')
  })

  it('cancels when the connection closes while the page check never answers', async () => {
    const { options } = fakePage(true)
    const gone = new AbortController()
    const hung = () => new Promise<boolean>(() => undefined)
    const waiting = waitForSignin(options({ isWall: hung, gone: gone.signal, timeoutMs: 5000 }))
    setTimeout(() => gone.abort(), 20)
    expect(await waiting).toBe('cancelled')
  })

  it('cancels when the connection closes', async () => {
    const { options } = fakePage(true)
    const gone = new AbortController()
    const waiting = waitForSignin(options({ gone: gone.signal }))
    setTimeout(() => gone.abort(), 20)
    expect(await waiting).toBe('cancelled')
  })
})
