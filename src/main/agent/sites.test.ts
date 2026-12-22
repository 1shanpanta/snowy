import { describe, expect, it } from 'vitest'
import { carriesData, siteFacts } from './sites'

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

describe('carriesData', () => {
  it.each([
    ['https://a.test/', false],
    ['https://a.test/commit/4f1c2a9b8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a', false],
    ['https://a.test/?', false],
    [`https://a.test/${'a'.repeat(199)}`, false],
    [`https://a.test/${'a'.repeat(200)}`, true],
    ['https://a.test/?q=1', true],
    ['https://a.test/#part', true],
    ['https://name@a.test/', true],
    ['https://:word@a.test/', true]
  ])('%s is %s', (url, carries) => {
    expect(carriesData(url)).toBe(carries)
  })
})
