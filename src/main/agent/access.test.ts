import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DeviceInfo } from '../../shared/devices'
import { callDeviceTool, type DeviceAccess } from './device-tools'
import { Rig, tick, type Peer } from './test-kit'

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

  it('never runs when the stop comes while it waits for its turn on the tab', async () => {
    const live = await rig.agent()
    rig.page.outlineDelay = 200
    void live.send('read_page', { tabId: 'tab' })
    void live.send('click', { tabId: 'tab', ref: 7 })
    await tick(30)
    rig.agents.setPaused(true)
    await tick(600)
    expect(rig.page.writes).toEqual([])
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
