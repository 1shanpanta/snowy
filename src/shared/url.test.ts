import { describe, expect, it } from 'vitest'
import { httpUrl, sameUrl, toUrl } from './url'

describe('httpUrl', () => {
  it('accepts http and https and normalizes', () => {
    expect(httpUrl('https://example.com')).toBe('https://example.com/')
    expect(httpUrl('http://localhost:3000/a')).toBe('http://localhost:3000/a')
  })
  it('refuses other schemes, bare hosts and junk', () => {
    for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'example.com', '']) {
      expect(httpUrl(bad)).toBeNull()
    }
  })
})

describe('toUrl', () => {
  it('adds https to a bare host', () => {
    expect(toUrl('example.com/path')).toBe('https://example.com/path')
  })
  it('uses http for localhost with a port', () => {
    expect(toUrl('localhost:3000')).toBe('http://localhost:3000')
  })
  it('searches for text with spaces', () => {
    expect(toUrl('snowy browser')).toBe('https://duckduckgo.com/?q=snowy%20browser')
  })
  it('blocks javascript and data URLs', () => {
    expect(toUrl('javascript:alert(1)')).toBeNull()
    expect(toUrl('data:text/html,hi')).toBeNull()
  })
  it('returns null for empty input', () => {
    expect(toUrl('   ')).toBeNull()
  })
})

describe('sameUrl', () => {
  it('ignores hash and trailing slash', () => {
    expect(sameUrl('https://a.com/x/#top', 'https://a.com/x')).toBe(true)
  })
  it('treats a www redirect as the same page', () => {
    expect(sameUrl('https://wikipedia.org', 'https://www.wikipedia.org/')).toBe(true)
  })
  it('keeps different hosts apart', () => {
    expect(sameUrl('https://a.com/x', 'https://b.com/x')).toBe(false)
  })
  it('keeps different paths apart', () => {
    expect(sameUrl('https://a.com/x', 'https://a.com/y')).toBe(false)
  })
})
