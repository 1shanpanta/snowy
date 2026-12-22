import { describe, expect, it } from 'vitest'
import { siteFacts } from './sites'

describe('siteFacts', () => {
  it.each([
    ['https://www.threads.net/', 'Meta'],
    ['https://www.threads.com/@someone', 'Meta'],
    ['https://www.tiktok.com./upload', 'TikTok'],
    ['https://www.instagram.com/p/1', 'Instagram'],
    ['https://x.com/home', 'X'],
    ['https://accounts.google.com/signin', 'Google account'],
    ['https://appleid.apple.com/', 'Apple ID'],
    ['https://notx.com/', null],
    ['https://instagram.com.evil.example/', null],
    ['https://www.google.com/search?q=a', null]
  ])('guards %s as %s', (url, guard) => {
    expect(siteFacts(url).guard).toBe(guard)
  })

  it('returns no host for text that is not a URL', () => {
    expect(siteFacts('not a url')).toEqual({ host: '', guard: null })
  })
})
