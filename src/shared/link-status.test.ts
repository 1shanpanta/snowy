import { describe, expect, it } from 'vitest'
import { linkParts } from './link-status'

const whole = (url: string) => {
  const { site, path, tail } = linkParts(url)
  return site + path + tail
}

describe('linkParts', () => {
  it('keeps the host apart, and the middle of a long path where a box can cut it', () => {
    const path = `/${'a'.repeat(60)}/the-end-of-the-address.html`
    const parts = linkParts(`https://shop.test:8080${path}`)
    expect(parts.site).toBe('https://shop.test:8080')
    expect(parts.path + parts.tail).toBe(path)
    expect(parts.tail).toHaveLength(24)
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

  it('sends a short part of an address of many megabytes', () => {
    const parts = linkParts(`data:text/plain,${'x'.repeat(2_000_000)}`)
    expect(parts.path.length + parts.tail.length).toBeLessThan(400)
  })
})
