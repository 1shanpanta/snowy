import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeviceInfo } from '../../shared/devices'
import { callDeviceTool, type DeviceAccess } from './device-tools'
import { setWatched } from './pointer'
import type { Stops } from './stops'
import { Peer, Rig, tick } from './test-kit'

let rig: Rig
beforeEach(async () => {
  rig = await new Rig().start()
})
afterEach(() => rig.stop())

/** Two clicks: the first lands at once, the second waits 0.3 to 0.9 s in the pacer. */
async function secondClickWaits(live: Peer) {
  expect((await live.send('click', { tabId: 'tab', ref: 7 })).ok).toBe(true)
  void live.send('click', { tabId: 'tab', ref: 7 })
  await tick(20)
  expect(rig.page.writes).toHaveLength(1)
}

describe('a click that waits when access ends', () => {
  it.each([
    ['Stop All Agents', () => rig.agents.setPaused(true)],
    ['a stop of the agent', () => rig.agents.setClientStopped('bot', true)],
    ['a revoke', () => rig.agents.revokeClient('bot')],
    ['an unshare of the tab', () => rig.agents.setShared('bot', 'tab', false)]
  ])('never runs after %s', async (_name, end) => {
    await secondClickWaits(await rig.agent())
    end()
    await tick(1200)
    expect(rig.page.writes).toHaveLength(1)
  })

  it('never runs when the stop comes while the pointer glides to the element', async () => {
    const live = await rig.agent()
    setWatched(() => true)
    void live.send('click', { tabId: 'tab', ref: 7 })
    await tick(100)
    rig.agents.setPaused(true)
    await tick(600)
    setWatched(() => false)
    expect(rig.page.calls.map((call) => call.method)).toContain('DOM.getContentQuads')
    expect(rig.page.writes).toEqual([])
  })
})

describe('a connection that outlives its grant', () => {
  const HALF_A_DAY_AND_MORE = 13 * 3_600_000
  afterEach(() => vi.useRealTimers())

  it('is refused and closed on its next call', async () => {
    const live = await rig.agent()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + HALF_A_DAY_AND_MORE)
    expect(await live.send('read_page', { tabId: 'tab' })).toMatchObject({ ok: false })
    await tick()
    expect(live.closed).toBe(true)
  })

  it('does not click when the grant ends while the click waits', async () => {
    const live = await rig.agent()
    vi.useFakeTimers({ toFake: ['Date'] })
    await secondClickWaits(live)
    vi.setSystemTime(Date.now() + HALF_A_DAY_AND_MORE)
    await tick(1200)
    expect(rig.page.writes).toHaveLength(1)
  })
})

describe('a new approval with fewer spaces', () => {
  beforeEach(() => {
    rig.spaces = [{ id: 'a', name: 'Work' }, { id: 'b', name: 'Bank' }]
    rig.tabs = [{ id: 'bank-tab', profile: 'b', owner: null }]
  })

  it('narrows a connection that is already open, and takes its tabs of the other space', async () => {
    const old = await rig.hello('bot', await rig.connect('bot', ['a', 'b']))
    expect(rig.agents.setShared('bot', 'bank-tab', true)).toBe(true)
    await rig.connect('bot', ['a'])
    expect(await old.send('list_profiles')).toMatchObject({ result: [{ id: 'a' }] })
    expect(await old.send('list_tabs')).toMatchObject({ result: [] })
    expect(await old.send('read_page', { tabId: 'bank-tab' })).toMatchObject({ ok: false })
  })

  it('ends the write window', async () => {
    let cards = 0
    rig.stop()
    rig = await new Rig().start({ confirmWrite: async () => ++cards > 0 })
    const key = await rig.connect('bot')
    const live = await rig.hello('bot', key)
    rig.agents.setShared('bot', 'tab', true)
    await live.send('click', { tabId: 'tab', ref: 7 })
    await rig.connect('bot')
    await live.send('click', { tabId: 'tab', ref: 7 })
    expect(cards).toBe(2)
  })
})

describe('a revoke when the grants file cannot be written', () => {
  it('cuts the agent first and then reports the failure', async () => {
    let full = false
    rig.stop()
    rig = await new Rig().start({
      saveGrants: () => {
        if (full) throw new Error('ENOSPC')
      }
    })
    const live = await rig.agent()
    full = true
    expect(() => rig.agents.revokeClient('bot')).toThrow('could not save')
    await tick()
    expect(live.closed).toBe(true)
    expect(rig.agents.agents()).toEqual([])
  })
})

describe('a deleted space', () => {
  beforeEach(() => {
    rig.spaces = [{ id: 'a', name: 'Work' }, { id: 'b', name: 'Bank' }]
  })

  it('leaves the grants, the live connections and the mentions', async () => {
    const live = await rig.hello('bot', await rig.connect('bot', ['a', 'b']))
    await live.send('mention', { kind: 'pr', label: 'Fix', url: 'https://a.test/pr/1', profile: 'b' })
    rig.agents.dropProfile('b')
    expect(await live.send('list_profiles')).toMatchObject({ result: [{ id: 'a' }] })
    expect(rig.grants.live('bot')?.profiles).toEqual(['a'])
    expect(rig.agents.mentions()).toEqual([])
  })

  it('revokes an agent that has no other space', async () => {
    const live = await rig.hello('bot', await rig.connect('bot', ['b']))
    rig.agents.dropProfile('b')
    await tick()
    expect(live.closed).toBe(true)
    expect(rig.grants.live('bot')).toBeNull()
  })
})

describe('a stop and a restart of the app', () => {
  let saved: Stops
  const restart = async () => {
    rig.stop()
    const grants = rig.grants
    rig = new Rig()
    rig.grants = grants
    await rig.start({ stops: saved, saveStops: (stops) => (saved = stops) })
  }
  const hello = async (key: string) => (await Peer.open(rig.path)).send('hello', { client: 'bot', key })

  beforeEach(async () => {
    saved = { paused: false, clients: [] }
    await restart()
  })

  it('keeps an agent stopped until the user resumes it', async () => {
    const key = await rig.connect('bot')
    rig.agents.setClientStopped('bot', true)
    await restart()
    expect(await hello(key)).toMatchObject({ ok: false, error: expect.stringContaining('stopped') })
    rig.agents.setClientStopped('bot', false)
    await restart()
    expect(await hello(key)).toMatchObject({ ok: true })
  })

  it('keeps all agents stopped until the user resumes them', async () => {
    const key = await rig.connect('bot')
    rig.agents.setPaused(true)
    await restart()
    expect(await hello(key)).toMatchObject({ ok: false, error: expect.stringContaining('stopped') })
    rig.agents.setPaused(false)
    expect(saved.paused).toBe(false)
  })

  it('keeps a stopped agent listed after its grant ends, so the user can resume it', async () => {
    rig.grants.create('bot', ['a'], -1)
    rig.agents.setClientStopped('bot', true)
    await restart()
    expect(rig.agents.agents()).toMatchObject([{ client: 'bot', stopped: true }])
  })

  it('lets an agent pair again when its grant is gone but its stop was still saved', async () => {
    saved = { paused: false, clients: ['bot'] }
    await restart()
    expect(await hello(await rig.connect('bot'))).toMatchObject({ ok: true })
  })

  it('forgets the stop of a revoked agent', async () => {
    await rig.connect('bot')
    rig.agents.setClientStopped('bot', true)
    rig.agents.revokeClient('bot')
    expect(saved.clients).toEqual([])
  })
})

describe('a device action that waits for its approval', () => {
  it('never runs when the agent is gone by the time the user allows', async () => {
    const taps: number[] = []
    const info: DeviceInfo = { id: 'ios:a', platform: 'ios', name: 'hot-a', state: 'booted' }
    const devices = {
      agentDevice: async () => ({ ...info, tap: async (x: number) => void taps.push(x) })
    } as unknown as DeviceAccess
    const gone = new AbortController()
    const call = callDeviceTool(devices, 'device_tap', { deviceId: 'ios:a', x: 1, y: 1 }, {
      requireDevice: async () => gone.abort(),
      pace: async () => undefined,
      gone: gone.signal
    })
    await expect(call).rejects.toThrow('ended the access')
    expect(taps).toEqual([])
  })
})
