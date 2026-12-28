import { describe, expect, it } from 'vitest'
import { fitAddress, fitSite, linkParts } from './link-status'

const whole = (url: string) => {
  const { site, rest } = linkParts(url)
  return site + rest
}

describe('linkParts', () => {
  it('keeps the host apart from the rest of the address', () => {
    expect(linkParts('https://shop.test:8080/a?b=1#c')).toEqual({ site: 'https://shop.test:8080', rest: '/a?b=1#c' })
  })

  it('drops the user name and the password', () => {
    expect(whole('https://paypal.com:secret@evil.test/login')).toBe('https://evil.test/login')
  })

  it('shows a name in punycode', () => {
    expect(linkParts('https://xn--pple-43d.com/').site).toBe('https://xn--pple-43d.com')
  })

  it('takes out characters that turn text around', () => {
    expect(whole('mailto:a\u202Egpj.exe\u2066@a.test')).toBe('mailto:agpj.exe@a.test')
  })

  it('sends a short part of an address of many megabytes, with its end', () => {
    const { rest } = linkParts(`data:text/plain,${'x'.repeat(2_000_000)}end`)
    expect(rest.length).toBeLessThan(700)
    expect(rest.endsWith('end')).toBe(true)
  })
})

describe('fitSite', () => {
  const words = ' is full screen. Hold Esc to leave.'
  const fit = (site: string, width: number) => fitSite(site, (start) => (start + words).length <= width) + words

  it('leaves a site that fits', () => {
    expect(fit('film.test', 60)).toBe(`film.test${words}`)
  })

  it('keeps the words after a long site, and the end of the site', () => {
    expect(fit(`${'login.bank.example.'.repeat(4)}evil.test`, 50)).toBe(`…mple.evil.test${words}`)
  })
})

describe('fitAddress', () => {
  /** A box that holds this many characters. */
  const fit = (site: string, rest: string, width: number) => {
    const cut = fitAddress({ site, rest }, (text) => text.length <= width)
    return cut.site + cut.rest
  }

  it('leaves an address that fits', () => {
    expect(fit('https://a.test', '/one', 30)).toBe('https://a.test/one')
  })

  it('cuts the middle once, and keeps the start and the end of the path', () => {
    expect(fit('https://a.test', '/travel/guides/day-two.html#hours', 28)).toBe('https://a.test/travel…#hours')
  })

  it('cuts the start of a host that is wider than the box, and nothing else', () => {
    expect(fit('https://login.bank.example.evil.test', '/signin', 17)).toBe('…xample.evil.test')
  })

  it('cuts an address with no host in the middle', () => {
    expect(fit('', 'mailto:someone@a-very-long-name.test', 14)).toBe('mailto:…e.test')
  })
})
