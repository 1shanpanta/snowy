import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DeviceError } from '../devices/types'
import { ActionLog } from './action-log'
import type { DeviceAccess } from './device-tools'
import type { ServerDeps } from './server'
import { Peer, Rig, tick } from './test-kit'

let rig: Rig
/** The answers to the next cards, then allow. */
let answers: boolean[]
let cards: number

const start = async (deps: Partial<ServerDeps> = {}) => {
  rig = await new Rig().start({
    confirmWrite: async () => {
      cards++
      return answers.shift() ?? true
    },
    ...deps
  })
}
const restart = async (deps: Partial<ServerDeps>) => {
  rig.stop()
  await start(deps)
}

beforeEach(async () => {
  answers = []
  cards = 0
  await start()
})
afterEach(() => {
  vi.useRealTimers()
  rig.stop()
})

/** Oldest first. */
const log = () => rig.agents.activity().reverse()
const last = () => rig.agents.activity(1)[0]!
const click = (live: Peer, ref = 7) => live.send('click', { tabId: 'tab', ref })

/** A card that stays open until the test answers it. */
function heldCard() {
  let answer!: (allow: boolean) => void
  const confirmWrite: ServerDeps['confirmWrite'] = (_request, gone) =>
    new Promise((resolve) => {
      cards++
      answer = resolve
      gone.addEventListener('abort', () => resolve(false))
    })
  return { confirmWrite, answer: (allow: boolean) => answer(allow) }
}

describe('what one call leaves', () => {
  it('has the client, the session, the tool, the address and the times', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    const live = await rig.agent()
    await live.send('read_page', { tabId: 'tab' })
    expect(log()).toEqual([
      {
        at: 1_000_000,
        client: 'bot',
        session: '',
        tool: 'read_page',
        args: { tabId: 'tab' },
        url: 'https://a.test/form',
        ms: 0,
        bytes: expect.any(Number)
      }
    ])
    expect(rig.agents.activityTotal()).toBe(1)
  })

  it('has the size of the result, and none for a failed call', async () => {
    rig.page.title = 'caf\u00e9'
    const live = await rig.agent()
    const reply = await live.send('read_page', { tabId: 'tab' })
    expect(last().bytes).toBe(Buffer.byteLength(JSON.stringify((reply as { result: unknown }).result)))
    await live.send('read_page', { tabId: 'no-such-tab' })
    expect(last()).not.toHaveProperty('bytes')
  })

  it('is kept for a reply that hides the page', async () => {
    const send = rig.page.debugger.sendCommand
    rig.page.debugger.sendCommand = async (method, params) => {
      if (method === 'Accessibility.getFullAXTree') rig.page.emit('did-navigate', {}, 'https://www.paypal.com/')
      return send(method, params)
    }
    const live = await rig.agent()
    expect(await live.send('read_page', { tabId: 'tab' })).toMatchObject({ result: { hidden: expect.any(String) } })
    expect(last()).toMatchObject({ tool: 'read_page', bytes: expect.any(Number) })
  })

  it('is not made for hello, connect, bad arguments or an unknown tool', async () => {
    const live = await rig.agent()
    // The answer names the argument that is wrong.
    expect(await live.send('click', { tabId: 'tab' })).toMatchObject({ error: expect.stringMatching(/^Bad arguments: ref: /) })
    await live.send('nothing')
    expect(log()).toEqual([])
  })

  it('says whether a card or the open window allowed a click', async () => {
    const live = await rig.agent()
    await click(live)
    await click(live)
    expect(log().map((entry) => entry.approval)).toEqual(['card', 'window'])
  })

  it('has the error and no approval for a denied click and for the quiet time after it', async () => {
    answers = [false]
    const live = await rig.agent()
    await click(live)
    await click(live)
    expect(log().map((entry) => [entry.approval, entry.error])).toEqual([
      [undefined, 'The user denied this action.'],
      [undefined, 'The user denied a moment ago. Do not ask again yet.']
    ])
  })

  it.each([
    [true, ['card', 'card']],
    [false, [undefined, undefined]]
  ])('counts a card two calls share for both, when the answer is %s', async (allow, approvals) => {
    const card = heldCard()
    await restart({ confirmWrite: card.confirmWrite })
    const live = await rig.agent()
    const both = Promise.all([click(live), click(live)])
    await tick()
    card.answer(allow)
    await both
    expect(cards).toBe(1)
    expect(log().map((entry) => entry.approval)).toEqual(approvals)
  })

  it('says what allowed a link that can carry data, and where a denied one goes', async () => {
    const live = await rig.agent()
    await live.send('read_page', { tabId: 'tab' })
    const open = (url: string) => live.send('new_tab', { profile: 'a', url })
    await open('https://b.test/?d=1')
    await open('https://b.test/?d=2')
    rig.page.url = 'https://c.test/'
    const read = await live.send('read_page', { tabId: 'tab' })
    const ref = parseInt((read as unknown as { result: { outline: string[] } }).result.outline[0]!)
    await live.send('click', { tabId: 'tab', ref })
    await open('https://c.test/?d=1')
    expect(log().slice(1).map((entry) => entry.approval)).toEqual(['card', 'window', undefined, 'card', 'window'])
    answers = [false]
    await live.send('navigate', { tabId: 'tab', url: 'https://www.instagram.com/?d=1' })
    expect(last()).toMatchObject({ url: 'https://www.instagram.com/?...', error: 'The user denied this action.' })
  })

  it('is kept when the agent is stopped while the card is open', async () => {
    await restart({ confirmWrite: heldCard().confirmWrite })
    void click(await rig.agent())
    await tick()
    rig.agents.setClientStopped('bot', true)
    await tick()
    expect(last()).toMatchObject({ tool: 'click', error: 'The connection closed before the user answered.' })
    expect(last().approval).toBeUndefined()
  })

  it.each([
    ['hunter2', 'card'],
    [null, undefined]
  ])('marks request_secret as allowed only when the user gave %s', async (value, approval) => {
    await restart({ askSecret: async () => value })
    const live = await rig.agent()
    await live.send('request_secret', { tabId: 'tab', ref: 7, label: 'GitHub token' })
    expect(last().approval).toBe(approval)
    expect(JSON.stringify(log())).not.toMatch(/hunter2|GitHub token/)
  })
})

describe('a device tool', () => {
  const device = {
    id: 'ios:a',
    name: 'hot-a',
    tap: async () => undefined,
    typeText: async (text: string) => {
      throw new DeviceError(`adb failed: input text ${text}`)
    }
  }
  beforeEach(async () => {
    rig.stop()
    rig = new Rig()
    rig.devices = { agentDevice: async () => device } as unknown as DeviceAccess
    await rig.start()
  })

  it('is logged with its approval', async () => {
    await (await rig.agent()).send('device_tap', { deviceId: 'ios:a', x: 1, y: 2 })
    expect(last()).toMatchObject({ tool: 'device_tap', args: { deviceId: 'ios:a', x: 1, y: 2 }, approval: 'card' })
    expect(last().url).toBeUndefined()
  })

  it('does not keep what adb says after a text that failed', async () => {
    const reply = await (await rig.agent()).send('device_type', { deviceId: 'ios:a', text: 'pa55word' })
    expect(reply).toMatchObject({ error: expect.stringContaining('pa55word') })
    expect(last()).toMatchObject({ approval: 'card', error: 'The device did not take the text.' })
    expect(JSON.stringify(log())).not.toContain('pa55word')
  })
})

describe('what is never in the log', () => {
  it('has no typed text, question, find query, page text or url query', async () => {
    rig.page.url = 'http://localhost:3000/callback?code=abc123#state=def456'
    const live = await rig.agent()
    await live.send('type', { tabId: 'tab', ref: 7, text: 'my typed words' })
    await live.send('find', { tabId: 'tab', query: 'needle' })
    await live.send('get_page_text', { tabId: 'tab' })
    await live.send('navigate', { tabId: 'tab', url: 'https://user:pw@b.test/in?token=ghi789' })
    const asked = live.send('ask_user', { question: 'Is this private?', options: ['yes please'] })
    await tick()
    rig.agents.answer(rig.agents.questions()[0]!.id, { kind: 'typed', text: 'the reply' })
    await asked
    await live.send('new_tab', { profile: 'a', url: 'data:text/plain,inside' })

    const json = JSON.stringify(log())
    expect(json).not.toMatch(/my typed words|needle|Page text|abc123|def456|ghi789|user:pw|private|yes please|the reply|inside/)
    expect(log().map((entry) => [entry.tool, entry.args, entry.url])).toMatchObject([
      ['type', { text: '14 characters' }, 'http://localhost:3000/callback?...'],
      ['find', { query: '6 characters' }, 'http://localhost:3000/callback?...'],
      ['get_page_text', {}, 'http://localhost:3000/callback?...'],
      ['navigate', { url: 'https://b.test/in?...' }, 'https://b.test/in?...'],
      ['ask_user', { question: '16 characters', options: '1 item' }, undefined],
      ['new_tab', { url: 'data:' }, 'data:']
    ])
  })

  it('has no address and no name of a tab the agent may not use', async () => {
    rig.tabs.push({ id: 'mine', profile: 'a', owner: null, url: 'https://bank.test/accounts' })
    const live = await rig.agent()
    rig.agents.setShared('bot', 'mine', true)
    await live.send('read_page', { tabId: 'mine' })
    rig.agents.setShared('bot', 'mine', false)
    await click(live, 7)
    await live.send('click', { tabId: 'mine', ref: 7 })
    expect(last().error).toContain('not available')
    expect(last().url).toBeUndefined()
    expect(last().target).toBeUndefined()
  })

  it('keeps the address of a tab that the call closed', async () => {
    const live = await rig.agent()
    const opened = await live.send('new_tab', { profile: 'a', url: 'https://c.test/done' })
    const tabId = (opened as { result: { tabId: string } }).result.tabId
    await live.send('close_tab', { tabId })
    expect(last()).toMatchObject({ tool: 'close_tab', url: 'https://c.test/done' })
  })
})

describe('the name of the element', () => {
  it.each([
    ['read_page', { tabId: 'tab' }],
    ['find', { tabId: 'tab', query: 'field' }]
  ])('comes from the last %s, until the tab moves', async (tool, args) => {
    const live = await rig.agent()
    await click(live)
    expect(last().target).toBeUndefined()
    await live.send(tool, args)
    await click(live)
    expect(last().target).toBe('Field 7')
    rig.page.url = 'https://a.test/other'
    await click(live)
    expect(last().target).toBeUndefined()
  })

  it('is kept from a read after a find that did not match it', async () => {
    rig.page.add(8)
    const live = await rig.agent()
    await live.send('read_page', { tabId: 'tab' })
    await live.send('find', { tabId: 'tab', query: 'Field 8' })
    await click(live)
    expect(last().target).toBe('Field 7')
  })

  it('comes from a later page too, and a read from the start replaces it', async () => {
    rig.page.add(8)
    const live = await rig.agent()
    await live.send('read_page', { tabId: 'tab', limit: 1 })
    await live.send('read_page', { tabId: 'tab', offset: 1 })
    await click(live, 8)
    expect(last().target).toBe('Field 8')
    await click(live, 7)
    expect(last().target).toBe('Field 7')
    await live.send('read_page', { tabId: 'tab', offset: 0, limit: 1 })
    await click(live, 8)
    expect(last().target).toBeUndefined()
  })

  it('comes from a line marked as hidden too, and the log says the agent asked for hidden text', async () => {
    const live = await rig.agent()
    const send = rig.page.debugger.sendCommand
    rig.page.debugger.sendCommand = async (method, params) => {
      if (method !== 'Accessibility.getFullAXTree') return send(method, params)
      return { nodes: [{ role: { value: 'link' }, name: { value: 'Delete' }, backendDOMNodeId: 7 }] }
    }
    rig.page.hiddenNodes = [7]
    await live.send('read_page', { tabId: 'tab' })
    await click(live)
    expect(last().target).toBe('Delete')
    await live.send('get_page_text', { tabId: 'tab', hidden: true })
    expect(last().args['hidden']).toBe(true)
  })

  it('does not keep the value of a field', async () => {
    rig.page.add(8).text = 'typed before'
    const live = await rig.agent()
    await live.send('read_page', { tabId: 'tab' })
    await click(live, 8)
    expect(last().target).toBe('Field 8')
  })

  it('has no control or bidi characters, like every other string', async () => {
    const send = rig.page.debugger.sendCommand
    rig.page.debugger.sendCommand = async (method, params) =>
      method === 'Accessibility.getFullAXTree'
        ? { nodes: [{ role: { value: 'button' }, name: { value: 'Pay\u202e\nnow' + 'x'.repeat(80) }, backendDOMNodeId: 7 }] }
        : send(method, params)
    const live = await rig.agent()
    await live.send('read_page', { tabId: 'tab' })
    await click(live)
    await live.send('recipe_get', { name: 'a\u0007\u2066b' })
    expect(log()[1]!.target).toBe(`Pay now${'x'.repeat(53)}...`)
    expect(last().args).toEqual({ name: 'a  b' })
    expect(last().error).toBe('No recipe named "a  b". Call recipe_list.')
  })
})

describe('one log for all agents', () => {
  it('keeps a revoked agent, and tells two sessions apart', async () => {
    const key = await rig.connect('bot')
    for (const session of ['one', 'two']) await (await rig.hello('bot', key, session)).send('list_tabs')
    rig.agents.revokeClient('bot')
    expect(log().map((entry) => [entry.client, entry.session])).toEqual([
      ['bot', 'one'],
      ['bot', 'two']
    ])
  })

  it.each([
    ['reads', 'list_tabs', {}],
    ['failing calls', 'read_page', { tabId: 'no-such-tab' }]
  ])('does not let 1000 %s push out an allowed click', async (_name, tool, args) => {
    const live = await rig.agent()
    await click(live)
    for (let n = 0; n < 1000; n++) await live.send(tool, args)
    expect(log()).toHaveLength(1000)
    expect(log()[0]).toMatchObject({ tool: 'click', approval: 'card' })
    expect(rig.agents.activityTotal()).toBe(1001)
  })

  it('drops an unapproved error before an allowed action, and then the oldest', () => {
    const actions = new ActionLog(() => undefined)
    const add = (at: number, extra: object = {}) =>
      actions.add({ at, client: 'bot', session: '', tool: 'click', args: {}, ms: 0, ...extra })
    add(0, { approval: 'card' })
    add(1, { error: 'no' })
    for (let at = 2; at <= 1000; at++) add(at, { approval: 'window' })
    expect(actions.list().slice(-2).map((entry) => entry.at)).toEqual([2, 0])
    add(1001, { approval: 'card' })
    expect(actions.list().at(-1)!.at).toBe(2)
    expect(actions.list(1)[0]!.at).toBe(1001)
  })
})
