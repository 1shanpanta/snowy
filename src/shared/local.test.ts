import { describe, expect, it } from 'vitest'
import { localLabel, localPort, sameSource } from './local'

describe('localPort', () => {
  it.each([
    ['http://localhost:3000/app', 3000],
    ['http://127.0.0.1:8080', 8080],
    ['http://[::1]:5173/', 5173],
    ['https://localhost:8443', 8443],
    ['http://localhost', 80],
    ['https://127.0.0.1/', 443]
  ])('reads the port of %s', (url, port) => {
    expect(localPort(url)).toBe(port)
  })

  it.each([
    'https://example.com:3000',
    'http://localhost.evil.com:3000',
    'http://evil.com/localhost:3000',
    'http://user@evil.com:3000/#localhost',
    'file:///tmp/x.html',
    'not a url',
    ''
  ])('gives null for %s', (url) => {
    expect(localPort(url)).toBeNull()
  })
})

describe('sameSource', () => {
  it('treats two nulls as the same', () => {
    expect(sameSource(null, null)).toBe(true)
  })
  it('tells a null from a source, and a branch change from no change', () => {
    const a = { repo: 'snowy', branch: 'main' }
    expect(sameSource(a, null)).toBe(false)
    expect(sameSource(a, { ...a })).toBe(true)
    expect(sameSource(a, { ...a, branch: 'dev' })).toBe(false)
    expect(sameSource({ repo: 'x', branch: null }, null)).toBe(false)
  })
})

describe('localLabel', () => {
  it('shows the port alone when the source is unknown', () => {
    expect(localLabel(3000, null)).toBe(':3000')
  })
  it('adds the repo and the branch', () => {
    expect(localLabel(3000, { repo: 'snowy', branch: 'main' })).toBe(':3000 · snowy · main')
  })
  it('leaves out an unknown branch', () => {
    expect(localLabel(3000, { repo: 'snowy', branch: null })).toBe(':3000 · snowy')
  })
})
