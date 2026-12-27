import { describe, expect, it } from 'vitest'
import { groupServers, localLabel, localPort, sameSource, serverLine } from './local'
import type { Tab } from './types'

const shop = { repo: 'shop', branch: 'main' }
const tab = (groupId: string, url: string, source: Tab['source'] = shop): Tab => ({
  id: `${groupId} ${url}`,
  profileId: 'p',
  groupId,
  url,
  title: '',
  favicon: null,
  sleeping: false,
  loading: false,
  pinned: false,
  owner: null,
  audible: false,
  muted: false,
  source
})

describe('groupServers', () => {
  it('lists each port of the group once', () => {
    const tabs = [tab('a', 'http://localhost:3000/'), tab('a', 'http://127.0.0.1:3000/cart'), tab('a', 'http://localhost:4000/')]
    expect(groupServers(tabs, 'a')).toEqual([
      { port: 3000, source: shop },
      { port: 4000, source: shop }
    ])
  })

  it('counts no port of a pinned tab, and none that a pinned tab shows', () => {
    const pinned = { ...tab('a', 'http://localhost:3000/'), pinned: true }
    const tabs = [pinned, tab('a', 'http://localhost:3000/cart'), tab('a', 'http://localhost:4000/')]
    expect(groupServers(tabs, 'a')).toEqual([{ port: 4000, source: shop }])
  })

  it('leaves out a port that a tab of another group shows, under any loopback name', () => {
    const tabs = [tab('a', 'http://localhost:3000/'), tab('b', 'http://[::1]:3000/', null)]
    expect(groupServers(tabs, 'a')).toEqual([])
  })

  it('leaves out a server with no repo label, and a page that is not local', () => {
    const tabs = [tab('a', 'http://localhost:3000/', null), tab('a', 'https://example.com/')]
    expect(groupServers(tabs, 'a')).toEqual([])
  })
})

describe('serverLine', () => {
  it('names the port, the repo and the branch', () => {
    expect(serverLine(3000, shop)).toBe(':3000 shop main')
    expect(serverLine(3000, { repo: 'shop', branch: null })).toBe(':3000 shop')
  })
})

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
