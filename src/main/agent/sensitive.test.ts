import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WriteRequest } from './server'
import { Peer, Rig, tick } from './test-kit'

const BANK = 'https://www.chase.com/accounts'
const HOME = 'https://a.test/form'

let rig: Rig
let cards: WriteRequest[]
let allow: boolean
let key: string
let live: Peer

beforeEach(async () => {
  cards = []
  allow = true
  rig = await new Rig().start({ confirmWrite: async (request) => (cards.push(request), allow) })
  rig.logs.watch(rig.page.wc, () => rig.agents.activeClients('tab'))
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

/** The page loads another address by itself, as a redirect does. */
const move = (url: string) => {
  rig.page.url = url
  rig.page.emit('did-navigate', {}, url)
}
const call = (tool: string, args: object = {}, peer = live) => peer.send(tool, { tabId: 'tab', ...args })
const read = (peer = live) => call('get_page_text', {}, peer)
const newTab = (url: string) => live.send('new_tab', { profile: 'a', url })

const text = { ok: true, result: { text: 'Page text' } }
const denied = { ok: false, error: expect.stringContaining('denied this action') }
const hidden = { hidden: expect.stringContaining('chase.com, a bank or payment site') }

describe('a direct open', () => {
  it.each([
    ['new_tab', () => newTab(BANK)],
    ['navigate', () => call('navigate', { url: BANK })]
  ])('%s asks first, and loads nothing on deny', async (_tool, open) => {
    allow = false
    expect(await open()).toMatchObject(denied)
    expect(rig.tabs).toHaveLength(1)
    expect(rig.page.url).toBe(HOME)
    expect(cards).toMatchObject([{ what: BANK, sites: ['chase.com'], from: [], sensitive: 'bank or payment' }])
  })

  it('loads on allow, and one card covers the reads of the whole site', async () => {
    expect(await call('navigate', { url: BANK })).toMatchObject({ ok: true, result: { url: BANK } })
    expect(await read()).toMatchObject(text)
    move('https://secure.chase.com/')
    expect(await read()).toMatchObject(text)
    expect(cards).toHaveLength(1)
  })

  it('shows one card when the link also carries data', async () => {
    await read()
    await newTab(`${BANK}?d=1`)
    expect(cards).toMatchObject([{ from: ['a.test'], sensitive: 'bank or payment' }])
  })

  it('asks in an open write window, which skips only the link rule', async () => {
    // A gate keeps the Date.now of its making, so the clock is faked before the first one.
    vi.useFakeTimers({ toFake: ['Date'] })
    await read()
    move(BANK)
    await read()
    vi.setSystemTime(Date.now() + 9 * 60_000)
    await call('click', { ref: 7 })
    cards.length = 0
    // The open approval has ended, and the write window for this host has not.
    vi.setSystemTime(Date.now() + 2 * 60_000)
    await newTab(`${BANK}?d=1`)
    expect(cards).toMatchObject([{ sites: ['chase.com'], from: ['a.test'] }])
  })
})

describe('a read', () => {
  beforeEach(() => move(BANK))

  it.each(['read_page', 'get_page_text', 'screenshot', 'find', 'console_log', 'click', 'wait_for_signin'])(
    '%s is refused with no approval',
    async (tool) => {
      allow = false
      const args = tool === 'find' ? { query: 'x' } : tool === 'click' ? { ref: 7 } : {}
      expect(await call(tool, args)).toMatchObject(denied)
      expect(cards).toMatchObject([{ what: BANK, sites: ['chase.com'], from: [] }])
    }
  )

  it('does not count a denied site as read, and leaving needs no card', async () => {
    allow = false
    await read()
    expect(await call('navigate', { url: 'https://b.test/' })).toMatchObject({ ok: true })
    cards.length = 0
    rig.page.url = HOME
    await newTab('https://c.test/?d=1')
    expect(cards).toEqual([])
  })

  it('closes a tab with no card', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const opened = (await newTab(BANK)) as { result: { tabId: string } }
    cards.length = 0
    vi.setSystemTime(Date.now() + 11 * 60_000)
    expect(await live.send('close_tab', { tabId: opened.result.tabId })).toMatchObject({ result: { closed: true } })
    expect(cards).toEqual([])
  })

  it('is not shared between sessions, and a stop ends the approval', async () => {
    await read()
    await read(await session('other'))
    expect(cards).toHaveLength(2)
    rig.agents.setClientStopped('bot', true)
    rig.agents.setClientStopped('bot', false)
    await read(await session())
    expect(cards).toHaveLength(3)
  })
})

it('cuts the row of a sensitive tab in list_tabs', async () => {
  move('https://www.chase.com/a/1?token=s')
  expect(await live.send('list_tabs')).toMatchObject({ result: [{ id: 'tab', url: 'https://www.chase.com', title: '' }] })
  await read()
  expect(await live.send('list_tabs')).toMatchObject({ result: [{ url: rig.page.url, title: 'tab' }] })
  expect(cards).toHaveLength(1)
})

describe('a page that the tab moves to during a call', () => {
  const redirect = () => {
    rig.page.loadURL = async () => {
      move(BANK)
      rig.page.emit('did-stop-loading')
    }
  }

  it('is hidden after a redirect, and the next read asks', async () => {
    redirect()
    const response = await call('navigate', { url: 'https://b.test/' })
    expect(response).toMatchObject({ ok: true })
    expect((response as { result: unknown }).result).toEqual(hidden)
    expect(cards).toEqual([])
    const { actionId } = response as { actionId: string }
    expect(await live.send('action_status', { actionId })).toMatchObject({ result: { result: hidden } })
    await read()
    expect(cards).toHaveLength(1)
  })

  it('does not count as read', async () => {
    redirect()
    await call('navigate', { url: 'https://b.test/' })
    rig.page.url = HOME
    await newTab('https://c.test/?d=1')
    expect(cards).toEqual([])
  })

  it.each([
    ['moves away again', () => (move(BANK), move(HOME))],
    ['moves and closes', () => (move(BANK), (rig.tabs = []))],
    ['is moved there and unshared', () => (move(BANK), rig.agents.setShared('bot', 'tab', false))]
  ])('is hidden when the tab %s', async (_what, during) => {
    rig.page.outlineDelay = 40
    const reading = call('read_page')
    await tick(10)
    during()
    expect(await reading).toMatchObject({ ok: true, result: hidden })
    expect(rig.page.listenerCount('did-navigate')).toBe(1)
  })

  it('keeps the status of wait_for_signin', async () => {
    rig.page.executeJavaScript = async () => true
    const waiting = call('wait_for_signin')
    await tick(10)
    move(BANK)
    rig.page.executeJavaScript = async () => false
    rig.page.emit('did-stop-loading')
    expect((await waiting) as object).toMatchObject({ result: { status: 'signed-in', ...hidden } })
  })

  it('keeps the answer of request_secret', async () => {
    rig.stop()
    rig = await new Rig().start({ askSecret: async () => (move(BANK), null) })
    const peer = await rig.agent()
    expect(await peer.send('request_secret', { tabId: 'tab', ref: 7, label: 'Token' })).toMatchObject({
      result: { filled: false }
    })
  })
})

describe('the logs', () => {
  const load = (url: string, resourceType = 'xhr', referrer = '') =>
    rig.page.completed!({ webContentsId: rig.page.id, method: 'GET', resourceType, url, referrer, statusCode: 200 })
  const say = (message: string, sourceId = '') => void rig.page.emit('console-message', { level: 'info', message, sourceId, lineNumber: 1 })
  const urls = async (peer: Peer) =>
    ((await call('network_log', {}, peer)) as { result: { entries: { url: string }[] } }).result.entries.map((e) => e.url)
  const messages = async (peer: Peer) =>
    ((await call('console_log', {}, peer)) as { result: { entries: { text: string }[] } }).result.entries.map((e) => e.text)

  it('leave out an uncleared page for a session, while another of the client may see it', async () => {
    const other = await session('other')
    move(BANK)
    load('https://cdn.test/app.js')
    say('balance')
    await read()
    move(HOME)
    // Late, from the page that is gone.
    load('https://cdn.test/late.js', 'xhr', 'https://www.chase.com/')
    say('late', 'https://www.chase.com/app.js')
    expect(await urls(live)).toEqual(['https://cdn.test/app.js', 'https://cdn.test/late.js'])
    expect(await urls(other)).toEqual([])
    expect(await messages(live)).toEqual([BANK, 'balance', HOME, 'late'])
    expect(await messages(other)).toEqual([HOME])
  })

  it('leave out the request for a sensitive page itself', async () => {
    load(BANK, 'mainFrame')
    expect(await urls(live)).toEqual([])
  })

  it('keep a payment script on a shop page', async () => {
    move('https://shop.test/')
    load('https://www.paypal.com/sdk/js', 'script', 'https://shop.test/')
    expect(await urls(live)).toEqual(['https://www.paypal.com/sdk/js'])
    expect(cards).toEqual([])
  })

  it('do not merge the same text of two pages', async () => {
    move(BANK)
    say('tick')
    move(HOME)
    say('tick')
    expect(await messages(live)).toEqual([HOME, 'tick'])
  })
})

it('asks for a shared tab that the user moves to a sensitive site', async () => {
  await read()
  expect(cards).toEqual([])
  move(BANK)
  await read()
  expect(cards).toHaveLength(1)
})
