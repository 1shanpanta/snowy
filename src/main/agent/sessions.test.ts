import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WriteRequest } from './server'
import { Peer, Rig, tick } from './test-kit'

let rig: Rig
let cards: WriteRequest[]
/** The user's answer to each card that is open, the oldest first. */
let held: ((allow: boolean) => void)[]
/** What the next card gets at once, or null to leave it open. */
let answer: boolean | null
let key: string

beforeEach(async () => {
  cards = []
  held = []
  answer = true
  rig = await new Rig().start({
    confirmWrite: (request, gone) => {
      cards.push(request)
      if (answer !== null) return Promise.resolve(answer)
      // A card whose agent left closes with no answer, as in prompt.ts.
      return new Promise((resolve) => {
        gone.addEventListener('abort', () => resolve(false), { once: true })
        held.push(resolve)
      })
    }
  })
  key = await rig.connect('bot')
})
afterEach(() => {
  vi.useRealTimers()
  rig.stop()
})

const join = (session?: string) => rig.hello('bot', key, session)

async function open(peer: Peer, url = 'https://a.test/', profile = 'a'): Promise<string> {
  const response = await peer.send('new_tab', { profile, url })
  if (!response.ok) throw new Error(response.error)
  return (response.result as { tabId: string }).tabId
}

const listed = async (peer: Peer): Promise<string[]> =>
  ((await peer.send('list_tabs')) as { result: { id: string }[] }).result.map((tab) => tab.id)

const click = (peer: Peer, tabId: string) => peer.send('click', { tabId, ref: 7 })

/** Two sessions, each with a tab it opened. */
async function pair() {
  const a = await join('a')
  const b = await join('b')
  return { a, b, tabA: await open(a), tabB: await open(b) }
}

const refused = { ok: false, error: expect.stringContaining('denied a moment ago') }

describe('tabs of two sessions', () => {
  it('are never listed, read or closed by the other', async () => {
    const { a, b, tabA, tabB } = await pair()
    expect(await listed(a)).toEqual([tabA])
    expect(await listed(b)).toEqual([tabB])
    expect(await b.send('read_page', { tabId: tabA })).toMatchObject({ ok: false })
    expect(await b.send('close_tab', { tabId: tabA })).toMatchObject({ ok: false })
    expect(rig.tabs.map((tab) => tab.id)).toContain(tabA)
  })

  it('stay with a session that reconnects, and calls with no id share one', async () => {
    const { a, tabA } = await pair()
    a.close()
    expect(await listed(await join('a'))).toEqual([tabA])
    const plain = await join()
    const tab = await open(plain)
    plain.close()
    expect(await listed(await join())).toEqual([tab])
  })

  it('do not include a shared tab that no session opened, even one of this client', async () => {
    const { a, b } = await pair()
    rig.tabs.push({ id: 'mine', profile: 'a', owner: 'bot' })
    rig.agents.setShared('bot', 'mine', true)
    for (const peer of [a, b]) {
      expect(await listed(peer)).toContain('mine')
      expect(await peer.send('close_tab', { tabId: 'mine' })).toMatchObject({ result: { closed: false } })
    }
    expect(rig.tabs.map((tab) => tab.id)).toContain('mine')
  })

  it('all count for the client, and so do its sessions, not its sockets', async () => {
    await pair()
    await join('a')
    expect(rig.agents.agents()[0]).toMatchObject({ tabs: 2, sessions: 2, connected: true })
  })
})

describe('write approvals of two sessions', () => {
  it.each([
    ['tabs', 'https://a.test/'],
    ['a guarded site', 'https://www.instagram.com/']
  ])('for %s ask in each', async (_what, url) => {
    rig.page.url = url
    const { a, b, tabA, tabB } = await pair()
    expect((await click(a, tabA)).ok).toBe(true)
    expect((await click(b, tabB)).ok).toBe(true)
    expect(cards).toHaveLength(2)
  })

  it('show one card at a time, and a denial refuses the waiting session and a new one for 30 s', async () => {
    answer = null
    const { a, b, tabA, tabB } = await pair()
    const first = click(a, tabA)
    await tick()
    const second = click(b, tabB)
    await tick()
    expect(cards).toHaveLength(1)
    held[0]!(false)
    expect(await first).toMatchObject({ ok: false })
    expect(await second).toMatchObject(refused)
    const c = await join('c')
    const tabC = await open(c)
    expect(await click(c, tabC)).toMatchObject(refused)
    expect(cards).toHaveLength(1)
    answer = true
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 31_000)
    // A new session, because a gate made before this keeps the real clock.
    const d = await join('d')
    expect(await click(d, await open(d))).toMatchObject({ ok: true })
  })

  it('open the card of the waiting session when the one asking leaves', async () => {
    answer = null
    const { a, b, tabA, tabB } = await pair()
    void click(a, tabA)
    await tick()
    const second = click(b, tabB)
    await tick()
    a.close()
    await tick()
    expect(cards).toHaveLength(2)
    held[1]!(true)
    expect(await second).toMatchObject({ ok: true })
  })

  it('open no card for a waiting session that left', async () => {
    answer = null
    const { a, b, tabA, tabB } = await pair()
    const c = await join('c')
    const tabC = await open(c)
    void click(a, tabA)
    await tick()
    void click(b, tabB)
    await tick()
    const third = click(c, tabC)
    await tick()
    b.close()
    await tick()
    held[0]!(true)
    await tick()
    expect(cards).toHaveLength(2)
    held[1]!(true)
    expect(await third).toMatchObject({ ok: true })
  })

  it('leave the site pace shared', async () => {
    const { a, b, tabA, tabB } = await pair()
    await click(a, tabA)
    void click(b, tabB)
    await tick(20)
    expect(rig.page.writes).toHaveLength(1)
  })
})

describe('a write approval', () => {
  const B = 'https://b.test/'
  const ok = { ok: true }

  async function agent() {
    const live = await join()
    return { live, tab: await open(live) }
  }
  const named = () => cards.map((card) => card.sites)

  it('covers the host of the page, and no other', async () => {
    const { live, tab } = await agent()
    await open(live, B)
    await click(live, tab)
    await click(live, tab)
    expect(cards).toHaveLength(1)
    rig.page.url = B
    expect(await click(live, tab)).toMatchObject(ok)
    expect(named()).toEqual([['a.test'], ['b.test']])
    expect(cards[1]?.what).toBe('Click "Field 7" on b.test')
    rig.page.url = 'https://a.test/other'
    expect(await click(live, tab)).toMatchObject(ok)
    expect(cards).toHaveLength(2)
  })

  it('names the host it covers when the page moves before the card opens', async () => {
    const { live, tab } = await agent()
    rig.page.outlineDelay = 30
    const call = click(live, tab)
    await tick(10)
    rig.page.url = B
    await call
    expect(cards[0]).toMatchObject({ what: 'Click "Field 7" on a.test', sites: ['a.test'] })
  })

  it('names no site for a page with no host', async () => {
    rig.page.url = 'about:blank'
    const { live, tab } = await agent()
    await click(live, tab)
    expect(cards[0]).toMatchObject({ what: 'Click "Field 7" on this page', sites: [] })
  })

  it('keeps every ordinary host quiet for 30 s after a denial, but no guarded site', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { live, tab } = await agent()
    answer = false
    await click(live, tab)
    answer = true
    rig.page.url = B
    expect(await click(live, tab)).toMatchObject(refused)
    rig.page.url = 'https://www.instagram.com/'
    expect(await click(live, tab)).toMatchObject(ok)
    vi.setSystemTime(Date.now() + 31_000)
    rig.page.url = B
    expect(await click(live, tab)).toMatchObject(ok)
    expect(named()).toEqual([['a.test'], ['Instagram'], ['b.test']])
  })

  it('is asked once for two clicks on one host at the same time', async () => {
    answer = null
    const { live, tab } = await agent()
    const both = Promise.all([click(live, tab), click(live, tab)])
    await tick()
    held[0]!(true)
    expect(await both).toMatchObject([ok, ok])
    expect(cards).toHaveLength(1)
  })

  it('is asked in turn for two hosts at the same time', async () => {
    answer = null
    const { live, tab } = await agent()
    const first = click(live, tab)
    await tick()
    rig.page.url = B
    const second = click(live, tab)
    await tick()
    expect(cards).toHaveLength(1)
    // The fake has one page for all, so it goes back to the site of each call before the answer.
    rig.page.url = 'https://a.test/'
    held[0]!(true)
    expect(await first).toMatchObject(ok)
    rig.page.url = B
    await tick()
    held[1]!(true)
    expect(await second).toMatchObject(ok)
    expect(named()).toEqual([['a.test'], ['b.test']])
  })
})

describe('what the user controls reaches every session', () => {
  it('unshares a tab from all, one that a session opened too', async () => {
    const { a, b, tabA } = await pair()
    rig.agents.setShared('bot', tabA, true)
    expect(await listed(b)).toContain(tabA)
    rig.agents.setShared('bot', tabA, false)
    expect(await listed(a)).toEqual([])
    expect(await listed(b)).not.toContain(tabA)
    expect(rig.agents.sharedWith(tabA)).toEqual([])
  })

  it.each([
    ['a revoke', async () => void rig.agents.revokeClient('bot')],
    [
      'a stop',
      async () => {
        rig.agents.setClientStopped('bot', true)
        rig.agents.setClientStopped('bot', false)
      }
    ]
  ])('cuts both on %s', async (_what, end) => {
    const { a, b } = await pair()
    await end()
    await tick()
    expect([a.closed, b.closed]).toEqual([true, true])
  })

  it('ends the windows of both on a stop', async () => {
    const { a, b, tabA, tabB } = await pair()
    await click(a, tabA)
    await click(b, tabB)
    rig.agents.setClientStopped('bot', true)
    rig.agents.setClientStopped('bot', false)
    await click(await join('a'), tabA)
    await click(await join('b'), tabB)
    expect(cards).toHaveLength(4)
  })

  it.each([
    ['a deleted space', async () => rig.agents.dropProfile('b')],
    ['a new approval with fewer spaces', async () => void (await rig.connect('bot', ['a']))]
  ])('takes the tabs of %s from both', async (_what, end) => {
    rig.spaces = [{ id: 'a', name: 'Work' }, { id: 'b', name: 'Bank' }]
    key = await rig.connect('bot', ['a', 'b'])
    const a = await join('a')
    const b = await join('b')
    await open(a, 'https://a.test/', 'b')
    await open(b, 'https://a.test/', 'b')
    rig.tabs.push({ id: 'bank', profile: 'b', owner: null })
    rig.agents.setShared('bot', 'bank', true)
    await end()
    expect(await listed(a)).toEqual([])
    expect(await listed(b)).toEqual([])
  })

  it('ends the windows of both on a new approval', async () => {
    const { a, b, tabA, tabB } = await pair()
    await click(a, tabA)
    await click(b, tabB)
    await rig.connect('bot')
    await click(a, tabA)
    await click(b, tabB)
    expect(cards).toHaveLength(4)
  })
})

describe('a call cut after the click', () => {
  it('is told to a new connection of its session, and to no other session', async () => {
    const { a, b, tabA } = await pair()
    // The click lands, and the reply waits for the outline after it.
    void click(a, tabA)
    await vi.waitFor(() => expect(rig.page.writes).toHaveLength(1), 2000)
    a.close()
    const again = await join('a')
    const writes = { writes: [{ tool: 'click', tabId: tabA, state: 'started' }], note: expect.stringContaining('Read the page') }
    expect(await again.send('action_status')).toMatchObject({ result: writes })
    expect(await b.send('action_status')).toMatchObject({ result: { writes: [] } })
    await vi.waitFor(
      async () => expect(await again.send('action_status')).toMatchObject({ result: { writes: [{ state: 'done' }] } }),
      2000
    )
  })
})

describe('session ids', () => {
  it('stay with their connection: a second hello is refused', async () => {
    const peer = await join('a')
    expect(await peer.send('hello', { client: 'bot', key, session: 'b' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('signed in already')
    })
  })

  it('refuses a bad one with its own error', async () => {
    for (const session of ['', 'a b', 'x'.repeat(101)]) {
      const peer = await Peer.open(rig.path)
      expect(await peer.send('hello', { client: 'bot', key, session })).toMatchObject({
        ok: false,
        error: expect.stringContaining('Session id')
      })
    }
  })

  it('treats a session named default as any other', async () => {
    const tab = await open(await join())
    expect(await listed(await join('default'))).not.toContain(tab)
  })

  it('refuses a new one when all 32 are connected, and takes an existing one', async () => {
    for (let i = 0; i < 32; i++) await join(`s${i}`)
    const late = await Peer.open(rig.path)
    expect(await late.send('hello', { client: 'bot', key, session: 'new' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('32 sessions')
    })
    expect((await late.send('hello', { client: 'bot', key, session: 's0' })).ok).toBe(true)
  })

  it('drops the least recently used idle session at the cap', async () => {
    const peers: Peer[] = []
    for (let i = 0; i < 32; i++) peers.push(await join(`s${i}`))
    const tab0 = await open(peers[0]!)
    const tab1 = await open(peers[1]!)
    await listed(peers[0]!)
    peers[0]!.close()
    peers[1]!.close()
    await tick()
    const added = await join('new')
    const kept = await join('s0')
    expect(await listed(kept)).toEqual([tab0])
    added.close()
    await tick()
    expect(await listed(await join('s1'))).not.toContain(tab1)
  })
})
