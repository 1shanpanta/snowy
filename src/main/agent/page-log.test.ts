import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PageLogs, type LogKind } from './page-log'
import { FakePage, Peer, Rig, tick } from './test-kit'

const say = (page: FakePage, message: string, level = 'info', sourceId = '', lineNumber = 0) =>
  void page.emit('console-message', { level, message, sourceId, lineNumber })

const load = (page: FakePage, url: string, outcome: { statusCode: number } | { error: string } = { statusCode: 200 }) => {
  const details = { webContentsId: page.id, method: 'GET', resourceType: 'xhr', url, ...outcome }
  if ('error' in outcome) page.errored!(details)
  // As Electron does, a completed request has an error field too.
  else page.completed!({ error: '', ...details })
}

const request = (url: string, status = 200) => ({ method: 'GET', type: 'xhr', status, url })

describe('the logs of a page', () => {
  let logs: PageLogs
  let page: FakePage
  beforeEach(() => {
    logs = new PageLogs()
    page = new FakePage()
    logs.watch(page.wc, () => ['bot'])
  })

  const read = (kind: LogKind = 'console', errorsOnly = false) => logs.read(page.wc, 'bot', kind, errorsOnly, () => true)
  const texts = (errorsOnly = false) => read('console', errorsOnly).entries.map((entry) => 'text' in entry && entry.text)

  it('gives the last 50, oldest first, and counts the older ones', () => {
    for (let i = 0; i < 60; i++) say(page, `m${i}`)
    expect(texts()).toEqual(Array.from({ length: 50 }, (_, i) => `m${i + 10}`))
    expect(read().more).toBe(10)
  })

  it('keeps 200, and an old error outlives a flood', () => {
    say(page, 'broke', 'error')
    load(page, 'https://a.test/broke', { statusCode: 500 })
    for (let i = 0; i < 300; i++) {
      say(page, `m${i}`)
      load(page, `https://a.test/${i}`)
    }
    expect(read().more).toBe(150)
    expect(read('network').more).toBe(150)
    expect(texts(true)).toEqual(['broke'])
    expect(read('network', true).entries).toEqual([request('https://a.test/broke', 500)])
  })

  it('drops the oldest error when all are errors', () => {
    for (let i = 0; i < 201; i++) say(page, `e${i}`, 'error')
    expect(read().more).toBe(150)
    expect(texts()[0]).toBe('e151')
    expect(texts().at(-1)).toBe('e200')
  })

  it('counts a message that repeats, and leaves a result that was read', () => {
    say(page, 'tick')
    const before = read()
    say(page, 'tick')
    say(page, 'tick')
    say(page, 'tick', 'error')
    expect(read().entries).toEqual([
      { level: 'info', text: 'tick', times: 3 },
      { level: 'error', text: 'tick' }
    ])
    expect(before.entries).toEqual([{ level: 'info', text: 'tick' }])
  })

  it('keeps errors, warnings and navigations of the console with errorsOnly', () => {
    page.emit('did-navigate', {}, 'https://a.test/')
    for (const level of ['debug', 'info', 'warning', 'error']) say(page, level, level)
    expect(read('console', true).entries).toEqual([
      { level: 'navigation', text: 'https://a.test/' },
      { level: 'warning', text: 'warning' },
      { level: 'error', text: 'error' }
    ])
  })

  it('keeps failed requests and status 400 and up with errorsOnly', () => {
    for (const statusCode of [101, 200, 304, 399, 400, 503]) load(page, `https://a.test/${statusCode}`, { statusCode })
    load(page, 'https://a.test/down', { error: 'net::ERR_FAILED' })
    expect(read('network', true).entries).toEqual([
      request('https://a.test/400', 400),
      request('https://a.test/503', 503),
      { method: 'GET', type: 'xhr', error: 'net::ERR_FAILED', url: 'https://a.test/down' }
    ])
    expect(read('network').entries).toHaveLength(7)
  })

  it('clips a long message and a long address', () => {
    say(page, 'x'.repeat(600))
    load(page, `https://a.test/${'y'.repeat(600)}`)
    expect(texts()).toEqual([`${'x'.repeat(500)}...`])
    expect(read('network').entries[0]).toMatchObject({ url: `https://a.test/${'y'.repeat(285)}...` })
  })

  it.each([
    ['http://localhost:3000/a?k=1#f', 'http://localhost:3000/a?k=1'],
    ['ws://127.0.0.1:5173/?k=1', 'ws://127.0.0.1:5173/?k=1'],
    ['wss://[::1]/?k=1', 'wss://[::1]/?k=1'],
    ['https://a.test/a?token=s#f', 'https://a.test/a'],
    ['wss://a.test/s?token=s', 'wss://a.test/s'],
    ['https://me:pw@a.test/', 'https://a.test/']
  ])('writes the address %s as %s', (url, written) => {
    load(page, url)
    say(page, 'm', 'info', url, 4)
    page.emit('did-navigate', {}, url)
    expect(read('network').entries).toEqual([request(written)])
    expect(read().entries).toEqual([
      { level: 'info', text: 'm', source: `${written}:4` },
      { level: 'navigation', text: written }
    ])
  })

  it('does not mix two pages of one session', () => {
    const other = new FakePage()
    other.id = 2
    other.session = page.session
    logs.watch(other.wc, () => ['bot'])
    load(page, 'https://one.test/')
    // Both pages reach the one listener of their session.
    page.completed!({ webContentsId: 2, method: 'GET', resourceType: 'xhr', url: 'https://two.test/', statusCode: 200 })
    expect(read('network').entries).toEqual([request('https://one.test/')])
    expect(logs.read(other.wc, 'bot', 'network', false, () => true).entries).toEqual([request('https://two.test/')])
  })

  it('gives no room to what nobody could see', () => {
    let clients = ['bot']
    const watched = new FakePage()
    logs.watch(watched.wc, () => clients)
    say(watched, 'mine')
    load(watched, 'https://a.test/mine')
    clients = []
    for (let i = 0; i < 300; i++) {
      say(watched, `m${i}`)
      load(watched, `https://a.test/${i}`)
    }
    expect(logs.read(watched.wc, 'bot', 'console', false, () => true).entries).toEqual([{ level: 'info', text: 'mine' }])
    expect(logs.read(watched.wc, 'bot', 'network', false, () => true).entries).toEqual([request('https://a.test/mine')])
  })

  it('ignores a request of no page or of a page that is not watched', () => {
    page.completed!({ method: 'GET', resourceType: 'xhr', url: 'https://a.test/', statusCode: 200 })
    page.completed!({ webContentsId: 9, method: 'GET', resourceType: 'xhr', url: 'https://a.test/', statusCode: 200 })
    expect(read('network')).toEqual({ entries: [], more: 0 })
  })

  it('keeps nothing of a destroyed page', () => {
    say(page, 'old')
    load(page, 'https://a.test/')
    page.emit('destroyed')
    load(page, 'https://a.test/')
    expect(read()).toEqual({ entries: [], more: 0 })
    expect(read('network')).toEqual({ entries: [], more: 0 })
  })
})

describe('the logs an agent may read', () => {
  let rig: Rig
  let cards: number
  beforeEach(async () => {
    cards = 0
    rig = await new Rig().start({ confirmWrite: async () => (cards++, true) })
    rig.logs.watch(rig.page.wc, () => rig.agents.activeClients('tab'))
  })
  afterEach(() => {
    vi.useRealTimers()
    rig.stop()
  })

  /** One message and one request, both named. */
  const happen = (name: string) => {
    say(rig.page, name)
    load(rig.page, `https://a.test/${name}`)
  }

  async function seen(peer: Peer): Promise<string[]> {
    const messages = await peer.send('console_log', { tabId: 'tab' })
    const requests = await peer.send('network_log', { tabId: 'tab' })
    if (!messages.ok || !requests.ok) throw new Error('refused')
    const names = (messages.result as { entries: { text: string }[] }).entries.map((entry) => entry.text)
    expect((requests.result as { entries: { url: string }[] }).entries.map((entry) => entry.url)).toEqual(
      names.map((name) => `https://a.test/${name}`)
    )
    return names
  }

  it('leave out the time before a share and between an unshare and a new share', async () => {
    happen('before')
    const bot = await rig.agent()
    happen('first')
    rig.agents.setShared('bot', 'tab', false)
    happen('private')
    rig.agents.setShared('bot', 'tab', true)
    happen('second')
    expect(await seen(bot)).toEqual(['first', 'second'])
    expect(cards).toBe(0)
  })

  it('leave out, for a second agent, what came before its share', async () => {
    const bot = await rig.agent()
    happen('alone')
    const other = await rig.agent('other')
    happen('both')
    expect(await seen(other)).toEqual(['both'])
    expect(await seen(bot)).toEqual(['alone', 'both'])
  })

  it('do not count a repeat from before a share', async () => {
    await rig.agent()
    say(rig.page, 'tick')
    const other = await rig.agent('other')
    say(rig.page, 'tick')
    expect(await other.send('console_log', { tabId: 'tab' })).toMatchObject({
      result: { entries: [{ level: 'info', text: 'tick' }], more: 0 }
    })
  })

  it.each([
    [
      'it is stopped',
      async () => {
        rig.agents.setClientStopped('bot', true)
        happen('hidden')
        rig.agents.setClientStopped('bot', false)
      }
    ],
    [
      'all are stopped',
      async () => {
        rig.agents.setPaused(true)
        happen('hidden')
        rig.agents.setPaused(false)
      }
    ],
    [
      'it is revoked',
      async () => {
        rig.agents.revokeClient('bot')
        happen('hidden')
      }
    ],
    [
      'its grant expired',
      async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(Date.now() + 13 * 3_600_000)
        happen('hidden')
      }
    ]
  ])('record nothing while %s', async (_name, end) => {
    await rig.agent()
    happen('first')
    await end()
    await tick()
    const again = await rig.agent()
    happen('after')
    expect(await seen(again)).toEqual(['first', 'after'])
  })

  it('give the usual error for a tab of another session', async () => {
    const key = await rig.connect('bot')
    const a = await rig.hello('bot', key, 'a')
    const b = await rig.hello('bot', key, 'b')
    const opened = (await a.send('new_tab', { profile: 'a', url: 'https://a.test/' })) as { result: { tabId: string } }
    for (const tool of ['console_log', 'network_log']) {
      expect(await b.send(tool, { tabId: opened.result.tabId })).toMatchObject({
        ok: false,
        error: expect.stringContaining('not available to this agent')
      })
    }
    expect(cards).toBe(0)
  })
})
