import { afterEach, describe, expect, it } from 'vitest'
import type { ServerDeps } from './server'
import { Rig, tick, type Peer } from './test-kit'

let rig: Rig
afterEach(() => rig.stop())

const click = (live: Peer) => live.send('click', { tabId: 'tab', ref: 7 })
const changed = { ok: false, error: expect.stringContaining('page changed') }

/** An agent with a call that waits on a card until the test answers it. */
async function atCard(tool: string, args: Record<string, unknown>) {
  let answer: () => void = () => undefined
  const shown: (string | null)[] = []
  const deps: Partial<ServerDeps> = {
    confirmWrite: (request) => {
      shown.push(request.guard)
      return new Promise((resolve) => (answer = () => resolve(true)))
    },
    askSecret: (request) => {
      shown.push(request.site)
      return new Promise((resolve) => (answer = () => resolve('hunter2')))
    }
  }
  rig = await new Rig().start(deps)
  const live = await rig.agent()
  const call = live.send(tool, { tabId: 'tab', ref: 7, ...args })
  await tick()
  return { live, call, shown, answer: () => answer() }
}

describe('a ref from the page before', () => {
  it.each([
    ['another site', 'https://b.test/'],
    ['a reload', 'https://a.test/form']
  ])('does nothing after %s, even when the new page was read', async (_what, url) => {
    rig = await new Rig().start()
    const live = await rig.agent()
    const refOf = async () => {
      const read = await live.send('read_page', { tabId: 'tab' })
      return (read as unknown as { result: { outline: { ref: number }[] } }).result.outline[0]!.ref
    }
    const old = await refOf()
    await live.send('navigate', { tabId: 'tab', url })
    const fresh = await refOf()
    for (const [tool, args] of [['click', {}], ['type', { text: 'hello' }], ['request_secret', { label: 'Token' }]] as const) {
      expect(await live.send(tool, { tabId: 'tab', ref: old, ...args })).toMatchObject(changed)
    }
    expect(rig.page.writes).toEqual([])
    expect(await live.send('click', { tabId: 'tab', ref: fresh })).toMatchObject({ ok: true })
  })
})

describe('a page that changes while a call waits', () => {
  it.each([
    ['click', {}],
    ['type', { text: 'hello' }],
    ['request_secret', { label: 'Token' }]
  ])('gets no input from a %s approved for another site', async (tool, args) => {
    const { live, call, shown, answer } = await atCard(tool, args)
    expect(shown).toHaveLength(1)
    await live.send('navigate', { tabId: 'tab', url: 'https://www.instagram.com/p/1' })
    answer()
    expect(await call).toMatchObject(changed)
    expect(rig.page.writes).toEqual([])
  })

  it('gets no press when it moves while the pointer moves', async () => {
    rig = await new Rig().start()
    const live = await rig.agent()
    const send = rig.page.debugger.sendCommand
    rig.page.debugger.sendCommand = async (method, params) => {
      if (params?.['type'] === 'mouseMoved') rig.page.url = 'https://b.test/'
      return send(method, params)
    }
    expect(await click(live)).toMatchObject(changed)
    expect(rig.page.writes).toEqual([])
  })

  it('gets no input when the same site loads a new document', async () => {
    const { live, call, answer } = await atCard('click', {})
    await live.send('navigate', { tabId: 'tab', url: rig.page.url })
    answer()
    expect(await call).toMatchObject(changed)
    expect(rig.page.writes).toEqual([])
  })

  it('gets no click when it moves to a guarded site during the pause of an open window', async () => {
    const guards: (string | null)[] = []
    rig = await new Rig().start({ confirmWrite: async (request) => guards.push(request.guard) > 0 })
    const live = await rig.agent()
    await click(live)
    const second = click(live)
    await tick(20)
    rig.page.url = 'https://www.tiktok.com/upload'
    expect(await second).toMatchObject(changed)
    expect(rig.page.writes).toHaveLength(1)
    // The next call sees the new site and asks for it by name.
    await click(live)
    expect(guards).toEqual([null, 'TikTok'])
  })
})
