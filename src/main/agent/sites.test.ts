import { describe, expect, it } from 'vitest'
import { siteFacts } from './sites'

describe('siteFacts', () => {
  it.each([
    ['https://www.threads.net/', 'Meta'],
    ['https://www.threads.com/@someone', 'Meta'],
    ['https://www.tiktok.com./upload', 'TikTok'],
    ['https://notx.com/', null],
    ['not a url', null]
  ])('guards %s as %s', (url, guard) => {
    expect(siteFacts(url).guard).toBe(guard)
  })
})
