import { realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WriteRequest } from './server'
import { Peer, Rig, tick } from './test-kit'

const A = 'a.test'
const TO_B = 'https://b.test/?d=secret'
const TO_C = 'https://c.test/?d=secret'

let rig: Rig
let cards: WriteRequest[]
/** The user's answer to each card that is open, the oldest first. */
let held: ((allow: boolean) => void)[]
/** What the next card gets at once, or null to leave it open. */
let answer: boolean | null
let key: string
let live: Peer

beforeEach(async () => {
  cards = []
  held = []
  answer = true
  rig = await new Rig().start({
    confirmWrite: (request) => {
      cards.push(request)
      return answer === null ? new Promise((resolve) => held.push(resolve)) : Promise.resolve(answer)
    }
  })
  rig.spaces = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]
  key = await rig.connect('bot')
  live = await session()
})
afterEach(() => {
  vi.useRealTimers()
  rig.stop()
})

async function session(id?: string): Promise<Peer> {
  const peer = await rig.hello('bot', key, id)
  rig.agents.setShared('bot', 'tab', true)
  return peer
}

/** Reads the shared tab, which is on a.test. */
const read = (peer = live) => peer.send('get_page_text', { tabId: 'tab' })
const newTab = (url: string, peer = live) => peer.send('new_tab', { profile: 'a', url })
const navigate = (url: string) => live.send('navigate', { tabId: 'tab', url })
/** A tab of the user that the agent may use. */
function share(id: string, url: string) {
  rig.tabs.push({ id, profile: 'a', owner: null, url })
  rig.agents.setShared('bot', id, true)
}
const loaded = () => ({ tabs: rig.tabs.length, url: rig.page.url })

const denied = { ok: false, error: expect.stringContaining('denied this action') }
const quiet = { ok: false, error: expect.stringContaining('denied a moment ago') }

describe.each([
  ['new_tab', newTab],
  ['navigate', navigate]
])('%s to another site with data', (_tool, open) => {
  beforeEach(async () => {
    await read()
    share('other', 'https://other.test/')
    await live.send('get_page_text', { tabId: 'other' })
    // The fake page answers for every tab, and its own address is now a.test again.
    rig.page.url = 'https://a.test/form'
  })

  it('shows the address and what was read, and loads on allow', async () => {
    const before = loaded()
    expect(await open(TO_B)).toMatchObject({ ok: true })
    expect(cards).toMatchObject([{ what: TO_B, sites: ['b.test'], from: [A, 'other.test'], guard: null, device: null }])
    expect(loaded()).not.toEqual(before)
  })

  it('loads nothing on deny', async () => {
    answer = false
    const before = loaded()
    expect(await open(TO_B)).toMatchObject(denied)
    expect(loaded()).toEqual(before)
  })
})

describe('no card', () => {
  it('when nothing was read', async () => {
    await newTab(TO_B)
    await navigate(TO_C)
    expect(cards).toEqual([])
  })

  it.each([
    ['for the site that was read', 'https://a.test/form', 'https://a.test/?q=1'],
    ['for an address with no data', 'https://a.test/form', 'https://b.test/page'],
    ['for a server on this machine', 'https://a.test/form', 'http://localhost:3000/?q=1'],
    ['when only this machine was read', 'http://localhost:3000/', TO_B]
  ])('%s', async (_what, page, target) => {
    rig.page.url = page
    await read()
    expect(await newTab(target)).toMatchObject({ ok: true })
    expect(await navigate(target)).toMatchObject({ ok: true })
    expect(cards).toEqual([])
  })
})

it('asks for a site that was opened before with no data', async () => {
  await read()
  await newTab('https://b.test/')
  await newTab(TO_B)
  expect(cards).toHaveLength(1)
})

describe('an approval', () => {
  beforeEach(() => read())

  it('covers its host and no other', async () => {
    await newTab(TO_B)
    await newTab('https://b.test/?d=more')
    expect(cards).toHaveLength(1)
    await newTab(TO_C)
    expect(cards).toHaveLength(2)
  })

  it('is not shared with another session, which still shares what was read', async () => {
    await newTab(TO_B)
    await newTab(TO_B, await session('other'))
    expect(cards.map((card) => card.from)).toEqual([[A], [A]])
  })

  it('does not allow a click', async () => {
    await newTab(TO_B)
    await live.send('click', { tabId: 'tab', ref: 7 })
    expect(cards).toHaveLength(2)
    expect(cards[1]).toMatchObject({ from: null })
  })
})

describe('an open write window', () => {
  const click = () => live.send('click', { tabId: 'tab', ref: 7 })

  it('lets a link with data go to its own host, and to no other', async () => {
    rig.page.url = 'https://c.test/'
    await read()
    rig.page.url = 'https://a.test/form'
    await click()
    await newTab('https://a.test/?d=secret')
    expect(cards).toHaveLength(1)
    await newTab(TO_B)
    expect(cards).toHaveLength(2)
    expect(cards[1]).toMatchObject({ what: TO_B, sites: ['b.test'], from: [A, 'c.test'] })
  })

  it('does not cover a link to a guarded site', async () => {
    await read()
    rig.page.url = 'https://www.instagram.com/'
    await click()
    await newTab('https://www.instagram.com/?d=secret')
    expect(cards).toHaveLength(2)
    expect(cards[1]).toMatchObject({ sites: ['www.instagram.com'], from: [A] })
  })
})

it('keeps every host quiet for 30 s after a denial', async () => {
  await read()
  answer = false
  await newTab(TO_B)
  answer = true
  expect(await newTab(TO_C)).toMatchObject(quiet)
  expect(await newTab(TO_C, await session('other'))).toMatchObject(quiet)
  expect(cards).toHaveLength(1)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.now() + 31_000)
  expect(await newTab('https://d.test/?d=1')).toMatchObject({ ok: true })
})

describe('access that ends while the card is open', () => {
  it.each([
    ['new_tab', 'a stop', () => rig.agents.setClientStopped('bot', true)],
    ['new_tab', 'a revoke', () => rig.agents.revokeClient('bot')],
    ['new_tab', 'a new approval without the space', () => rig.connect('bot', ['b'])],
    ['new_tab', 'the end of the grant', () => later()],
    ['navigate', 'a stop', () => rig.agents.setClientStopped('bot', true)],
    ['navigate', 'a revoke', () => rig.agents.revokeClient('bot')],
    ['navigate', 'an unshare', () => rig.agents.setShared('bot', 'tab', false)],
    ['navigate', 'the end of the grant', () => later()],
    ['navigate', 'a closed tab', () => (rig.tabs = [])]
  ])('loads nothing: %s after %s', async (tool, _what, end) => {
    await read()
    answer = null
    void (tool === 'new_tab' ? newTab(TO_B) : navigate(TO_B))
    await tick()
    await end()
    const before = loaded()
    held[0]!(true)
    await tick()
    expect(loaded()).toEqual(before)
  })

  function later() {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 13 * 3_600_000)
  }
})

describe('what counts as read', () => {
  const from = async () => {
    await newTab(TO_B)
    return cards[0]?.from
  }

  it.each(['navigate', 'close_tab'])('keeps the site of a read that runs beside a %s', async (tool) => {
    share('mine', 'https://mail.test/')
    const opened = (await newTab('https://mail.test/')) as { result: { tabId: string } }
    const tabId = tool === 'close_tab' ? opened.result.tabId : 'mine'
    const reading = live.send('get_page_text', { tabId })
    const other = live.send(tool, { tabId, url: tool === 'navigate' ? TO_B : undefined })
    await Promise.all([reading, other])
    if (tool === 'close_tab') await newTab(TO_B)
    expect(cards[0]?.from).toContain('mail.test')
  })

  it('counts the page a navigate lands on, and not the one it leaves', async () => {
    await navigate('https://c.test/')
    expect(await from()).toEqual(['c.test'])
  })

  it('counts a page that the tab moves to during a read', async () => {
    rig.page.outlineDelay = 30
    const reading = live.send('read_page', { tabId: 'tab' })
    await tick(10)
    rig.page.url = 'https://moved.test/'
    await reading
    expect(await from()).toEqual(['moved.test', A])
  })

  it('counts the tabs that list_tabs names, newest first', async () => {
    share('mail', 'https://mail.test/')
    await live.send('list_tabs')
    expect(await from()).toEqual(['mail.test', A])
  })

  it.each(['console_log', 'network_log', 'find', 'screenshot'])('counts the page of a %s', async (tool) => {
    await live.send(tool, { tabId: 'tab', ...(tool === 'find' ? { query: 'x' } : {}) })
    expect(await from()).toEqual([A])
  })

  it('counts what the user sent to the inbox', async () => {
    rig.agents.send('bot', 'a', { kind: 'tab', url: 'https://mail.test/1', title: 'Mail' })
    await live.send('inbox')
    expect(await from()).toEqual(['mail.test'])
  })

  it('counts a local file in a shared tab', async () => {
    share('file', 'file:///tmp/taxes.html')
    await live.send('find', { tabId: 'file', query: 'x' })
    expect((await from())?.[0]).toBe('a local file')
  })

  it('counts an attached file', async () => {
    const path = join(realpathSync(rig.dir), 'notes.txt')
    writeFileSync(path, 'notes')
    rig.agents.attach('bot', { path, size: 5 })
    expect(await live.send('read_attachment', { name: 'notes.txt' })).toMatchObject({ ok: true })
    expect(await from()).toEqual(['an attached file'])
  })

  it('does not count a tab that is only closed, or one the agent may not use', async () => {
    const opened = (await newTab('https://c.test/')) as { result: { tabId: string } }
    await live.send('close_tab', { tabId: opened.result.tabId })
    rig.tabs.push({ id: 'private', profile: 'a', owner: null, url: 'https://private.test/' })
    await live.send('get_page_text', { tabId: 'private' })
    await newTab(TO_B)
    expect(cards).toEqual([])
  })
})
