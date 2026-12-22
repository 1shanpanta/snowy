import { describe, expect, it } from 'vitest'
import { googleSearch, httpUrl, NEW_TAB_URL, sameUrl, toUrl } from './url'

describe('googleSearch', () => {
  it('turns typed words into a Google search', () => {
    expect(googleSearch('snowy browser')).toBe('https://www.google.com/search?q=snowy%20browser')
  })
  it('leaves an address and a URL as they are', () => {
    expect(googleSearch('example.com')).toBe('example.com')
    expect(googleSearch('https://example.com/a b')).toBe('https://example.com/a b')
  })
  it('searches Google for the words of a Perplexity search address', () => {
    expect(googleSearch('https://www.perplexity.ai/search?q=snowy%20browser')).toBe('https://www.google.com/search?q=snowy%20browser')
  })
})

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
    expect(toUrl('snowy browser')).toBe('https://www.perplexity.ai/search?q=snowy%20browser')
  })
  it('opens Perplexity in a new tab', () => {
    expect(NEW_TAB_URL).toBe('https://www.perplexity.ai')
  })
  it('blocks javascript and data URLs', () => {
    expect(toUrl('javascript:alert(1)')).toBeNull()
    expect(toUrl('data:text/html,hi')).toBeNull()
  })
  it('returns null for empty input', () => {
    expect(toUrl('   ')).toBeNull()
  })
  it.each(['example.com:8080', 'mymac.local:3000/app', 'dev.internal:8443'])('opens the host and port %s', (text) => {
    expect(toUrl(text)).toBe(`https://${text}`)
  })
  it.each(['TypeError: x is not a function', 'site:github.com electron', 'note: buy milk'])('searches for "%s"', (text) => {
    expect(toUrl(text)).toBe(`https://www.perplexity.ai/search?q=${encodeURIComponent(text)}`)
  })
  it.each(['javascript: alert(1)', 'data:text/html,<p>a b</p>', 'mailto:someone@example.com', 'tel:12345'])('blocks %s', (text) => {
    expect(toUrl(text)).toBeNull()
  })
  it('opens a path as a file and does not send it to a search site', () => {
    expect(toUrl('/tmp/My Report #2.pdf')).toBe('file:///tmp/My%20Report%20%232.pdf')
  })
  it.each(['127.0.0.1:3000', '192.168.1.20/admin', '[::1]:5173'])('uses http for the IP address %s', (text) => {
    expect(toUrl(text)).toBe(`http://${text}`)
  })
  it('opens an international host name', () => {
    expect(toUrl('münchen.de')).toBe('https://münchen.de')
  })
  it('searches for a dotted number that is not an address', () => {
    expect(toUrl('1.2.3.4.5')).toBe('https://www.perplexity.ai/search?q=1.2.3.4.5')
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
  it('keeps a slash at the end of a query value', () => {
    expect(sameUrl('https://x.com/open?path=docs/', 'https://x.com/open?path=docs')).toBe(false)
  })
})
