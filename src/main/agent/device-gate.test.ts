import { mkdtempSync, rmSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DeviceInfo } from '../../shared/devices'
import { lineSplitter } from '../../shared/socket'
import type { WireResponse } from '../../shared/tools'
import { DeviceError, type Device } from '../devices/types'
import type { DeviceAccess } from './device-tools'
import { GrantStore } from './grants'
import { startAgentServer, type WriteRequest } from './server'
import type { Host } from './tools'

const info = (id: string, name: string): DeviceInfo => ({ id, platform: 'ios', name, state: 'booted' })

/** The devices the user opened in the panel. `ios:c` exists but was never opened. */
const OPENED = [info('ios:a', 'hot-a'), info('ios:b', 'hot-b')]

let touched: string[]
let asked: WriteRequest[]
let answer: boolean

const fakeDevice = (device: DeviceInfo) =>
  ({
    ...device,
    tap: async (x: number, y: number) => void touched.push(`${device.id} tap ${x},${y}`),
    swipe: async (...args: number[]) => void touched.push(`${device.id} swipe ${args.join(',')}`),
    typeText: async (text: string) => void touched.push(`${device.id} type ${text}`),
    key: async (key: string) => void touched.push(`${device.id} key ${key}`)
  }) as unknown as Device

const devices: DeviceAccess = {
  openedDevices: async () => OPENED,
  agentDevice: async (id) => {
    const found = OPENED.find((device) => device.id === id)
    if (!found) throw new DeviceError('The user has not opened that device in snowy.')
    return fakeDevice(found)
  },
  screenshot: async () => ({ image: 'AAAA', width: 100, height: 200, deviceWidth: 1000, deviceHeight: 2000 })
}

const host = { profiles: () => [{ id: 'a', name: 'A' }], tabs: () => [], devices } as unknown as Host

class Peer {
  private pending = new Map<number, (r: WireResponse) => void>()
  private nextId = 1

  private constructor(private conn: net.Socket) {
    conn.on(
      'data',
      lineSplitter((line) => {
        const response = JSON.parse(line) as WireResponse
        this.pending.get(response.id)?.(response)
      })
    )
  }

  static open(path: string): Promise<Peer> {
    return new Promise((resolve) => {
      const conn = net.connect(path, () => resolve(new Peer(conn)))
    })
  }

  send(tool: string, args: unknown): Promise<WireResponse> {
    const id = this.nextId++
    return new Promise((resolve) => {
      this.pending.set(id, resolve)
      this.conn.write(JSON.stringify({ id, tool, args }) + '\n')
    })
  }

  close(): void {
    this.conn.destroy()
  }
}

let dir: string
let stop: () => void
let agent: Peer
/** Another connection of the same client, in the session named. */
let joinSession: (session: string) => Promise<Peer>

beforeEach(async () => {
  touched = []
  asked = []
  answer = true
  dir = mkdtempSync('/tmp/snowy-test-')
  const path = join(dir, 'agent.sock')
  const server = await startAgentServer(
    {
      host,
      grants: new GrantStore(),
      saveGrants: () => undefined,
      stops: { paused: false, clients: [] },
      saveStops: () => undefined,
      confirmConnect: async () => true,
      confirmWrite: async (request) => {
        asked.push(request)
        return answer
      },
      askSecret: async () => null,
      recipes: () => ({ recipes: [], skipped: [] }),
      onChange: () => undefined
    },
    path
  )
  stop = () => server.stop()
  const asker = await Peer.open(path)
  const granted = await asker.send('connect', { client: 'claude-code', from: { cwd: '/x', parent: 'test' } })
  asker.close()
  agent = await Peer.open(path)
  const { key } = (granted as { result: { key: string } }).result
  await agent.send('hello', { client: 'claude-code', key })
  joinSession = async (session) => {
    const peer = await Peer.open(path)
    await peer.send('hello', { client: 'claude-code', key, session })
    return peer
  }
})

afterEach(() => {
  agent.close()
  stop()
  rmSync(dir, { recursive: true, force: true })
})

describe('device tools', () => {
  it('lists only the devices the user opened', async () => {
    expect(await agent.send('device_list', {})).toMatchObject({ ok: true, result: { devices: OPENED } })
  })

  it('refuses a device the user did not open, before any card', async () => {
    expect(await agent.send('device_tap', { deviceId: 'ios:c', x: 1, y: 1 })).toMatchObject({
      ok: false,
      error: expect.stringContaining('not opened')
    })
    expect(asked).toEqual([])
    expect(touched).toEqual([])
  })

  it('asks once for a device, and names it on the card', async () => {
    expect((await agent.send('device_screenshot', { deviceId: 'ios:a' })).ok).toBe(true)
    expect((await agent.send('device_tap', { deviceId: 'ios:a', x: 5, y: 6 })).ok).toBe(true)
    expect((await agent.send('device_key', { deviceId: 'ios:a', key: 'home' })).ok).toBe(true)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ client: 'claude-code', device: 'hot-a', guard: null, sites: [] })
    expect(touched).toEqual(['ios:a tap 5,6', 'ios:a key home'])
  })

  it('asks again for another device, because an approval covers one device only', async () => {
    await agent.send('device_tap', { deviceId: 'ios:a', x: 1, y: 1 })
    await agent.send('device_tap', { deviceId: 'ios:b', x: 1, y: 1 })
    expect(asked.map((request) => request.device)).toEqual(['hot-a', 'hot-b'])
  })

  it('asks again in another session of the client', async () => {
    const other = await joinSession('two')
    await agent.send('device_tap', { deviceId: 'ios:a', x: 1, y: 1 })
    await other.send('device_tap', { deviceId: 'ios:a', x: 1, y: 1 })
    other.close()
    expect(asked).toHaveLength(2)
  })

  it('refuses and touches nothing when the user denies', async () => {
    answer = false
    expect(await agent.send('device_tap', { deviceId: 'ios:a', x: 1, y: 1 })).toMatchObject({ ok: false })
    expect(await agent.send('device_screenshot', { deviceId: 'ios:a' })).toMatchObject({ ok: false })
    expect(touched).toEqual([])
  })

  it('returns the screenshot with the pixel size a tap uses', async () => {
    expect(await agent.send('device_screenshot', { deviceId: 'ios:a' })).toMatchObject({
      ok: true,
      result: { device: 'hot-a', image: 'AAAA', width: 100, deviceWidth: 1000, deviceHeight: 2000 }
    })
  })

  it('passes a swipe its default duration, and rejects a point off the screen origin', async () => {
    await agent.send('device_swipe', { deviceId: 'ios:a', x1: 1, y1: 2, x2: 3, y2: 4 })
    expect(touched).toEqual(['ios:a swipe 1,2,3,4,300'])
    expect((await agent.send('device_tap', { deviceId: 'ios:a', x: -1, y: 0 })).ok).toBe(false)
  })
})
