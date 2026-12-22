import { existsSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Run } from './exec'
import { iosDriver, parseDensity, parseSimctlList } from './ios'
import { DeviceError } from './types'

/** The shape of `xcrun simctl list devices --json`, cut down to the fields snowy reads. */
const SIMCTL_LIST = JSON.stringify({
  devices: {
    'com.apple.CoreSimulator.SimRuntime.iOS-27-2': [
      { udid: 'AAAA-1', name: 'hot-a', state: 'Booted', isAvailable: true },
      { udid: 'BBBB-2', name: 'hot-b', state: 'Shutdown', isAvailable: true },
      { udid: 'CCCC-3', name: 'warming', state: 'Booting', isAvailable: true },
      { udid: 'DDDD-4', name: 'broken', state: 'Shutdown', isAvailable: false }
    ],
    'com.apple.CoreSimulator.SimRuntime.watchOS-12-0': [{ udid: 'EEEE-5', name: 'Watch', state: 'Booted', isAvailable: true }]
  }
})

/** The shape of `idb describe --json`, cut down to the fields snowy reads. */
const IDB_DESCRIBE = JSON.stringify({
  udid: 'AAAA-1',
  screen_dimensions: { width: 1206, height: 2622, density: 3.0, width_points: 402, height_points: 874 }
})

/** The first bytes of a 1206 x 2622 JPEG. */
const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x0a, 0x3e, 0x04, 0xb6, 0x03]),
  Buffer.alloc(9)
])

type Call = { file: string; args: string[] }

function fakeRun(answers: (call: Call) => Buffer | undefined = () => undefined): { run: Run; calls: Call[] } {
  const calls: Call[] = []
  const run: Run = async (file, args) => {
    const call = { file, args }
    calls.push(call)
    return answers(call) ?? Buffer.alloc(0)
  }
  return { run, calls }
}

/** The answers of a machine with the simulators above, and idb that reports a density of 3. */
function machine(call: Call): Buffer | undefined {
  if (call.args[1] === 'list') return Buffer.from(SIMCTL_LIST)
  return call.args[0] === 'describe' ? Buffer.from(IDB_DESCRIBE) : undefined
}

async function first(run: Run) {
  const [device] = await iosDriver(run).list()
  if (!device) throw new Error('no device')
  return device
}

describe('parseSimctlList', () => {
  it('keeps available iOS devices and maps their state', () => {
    expect(parseSimctlList(SIMCTL_LIST)).toEqual([
      { udid: 'AAAA-1', name: 'hot-a', state: 'booted' },
      { udid: 'BBBB-2', name: 'hot-b', state: 'shutdown' },
      { udid: 'CCCC-3', name: 'warming', state: 'booting' }
    ])
  })
})

describe('parseDensity', () => {
  it('reads the pixels per point', () => {
    expect(parseDensity(IDB_DESCRIBE)).toBe(3)
  })

  it('throws when idb gives no density', () => {
    expect(() => parseDensity('{"screen_dimensions":{}}')).toThrow(DeviceError)
  })
})

describe('iOS device', () => {
  it('lists devices with a prefixed id', async () => {
    const { run } = fakeRun((call) => (call.args[0] === 'simctl' ? Buffer.from(SIMCTL_LIST) : undefined))
    const devices = await iosDriver(run).list()
    expect(devices.map((d) => [d.id, d.platform, d.name, d.state])).toEqual([
      ['ios:AAAA-1', 'ios', 'hot-a', 'booted'],
      ['ios:BBBB-2', 'ios', 'hot-b', 'shutdown'],
      ['ios:CCCC-3', 'ios', 'warming', 'booting']
    ])
  })

  it('boots and shuts down through simctl', async () => {
    const { run, calls } = fakeRun(machine)
    const device = await first(run)
    await device.boot()
    await device.shutdown()
    expect(calls.slice(1)).toEqual([
      { file: 'xcrun', args: ['simctl', 'boot', 'AAAA-1'] },
      { file: 'xcrun', args: ['simctl', 'shutdown', 'AAAA-1'] }
    ])
  })

  it('captures a frame as JPEG with its pixel size', async () => {
    // Like the real simctl, the fake saves the picture to the path it gets and prints nothing.
    const { run, calls } = fakeRun((call) => {
      if (call.args[1] === 'list') return Buffer.from(SIMCTL_LIST)
      if (call.args[1] === 'io') writeFileSync(call.args.at(-1) as string, JPEG)
      return undefined
    })
    const frame = await (await first(run)).frame()
    expect(frame).toMatchObject({ mime: 'image/jpeg', width: 1206, height: 2622 })
    const path = calls.at(-1)?.args.at(-1) as string
    expect(calls.at(-1)?.args.slice(0, 5)).toEqual(['simctl', 'io', 'AAAA-1', 'screenshot', '--type=jpeg'])
    expect(path).not.toBe('-')
    expect(existsSync(dirname(path))).toBe(false)
  })

  it('removes the temporary folder when the capture fails', async () => {
    let path = ''
    const { run } = fakeRun((call) => {
      if (call.args[1] === 'list') return Buffer.from(SIMCTL_LIST)
      if (call.args[1] === 'io') path = call.args.at(-1) as string
      return undefined
    })
    await expect((await first(run)).frame()).rejects.toThrow()
    expect(existsSync(dirname(path))).toBe(false)
  })

  it('taps in points, and asks idb for the density only once', async () => {
    const { run, calls } = fakeRun(machine)
    const device = await first(run)
    await device.tap(603, 1311)
    await device.tap(300, 900)
    const idb = calls.filter((call) => call.file === 'idb')
    expect(idb.map((call) => call.args[0])).toEqual(['describe', 'ui', 'ui'])
    expect(idb[1]?.args.slice(0, 4)).toEqual(['ui', 'tap', '201', '437'])
    expect(idb[2]?.args.slice(2, 4)).toEqual(['100', '300'])
  })

  it('sends whole points to idb for a pixel that falls between two points', async () => {
    const { run, calls } = fakeRun(machine)
    const device = await first(run)
    await device.tap(100, 200)
    await device.swipe(100, 200, 1205, 2621, 300)
    const [tap, swipe] = calls.filter((call) => call.args[0] === 'ui')
    expect(tap?.args.slice(2, 4)).toEqual(['33', '66'])
    expect(swipe?.args.slice(4, 8)).toEqual(['33', '66', '401', '873'])
  })

  it('swipes in points with the duration in seconds', async () => {
    const { run, calls } = fakeRun(machine)
    await (await first(run)).swipe(300, 1200, 300, 600, 250)
    expect(calls.at(-1)?.args.slice(0, 8)).toEqual(['ui', 'swipe', '--duration', '0.25', '100', '400', '100', '200'])
  })

  it('runs describe before the first input of any kind, so the idb companion exists', async () => {
    const { run, calls } = fakeRun(machine)
    await (await first(run)).key('home')
    expect(calls.filter((call) => call.file === 'idb').map((call) => call.args[0])).toEqual(['describe', 'ui'])
  })

  it('passes text after a double dash, so a leading dash stays text', async () => {
    const { run, calls } = fakeRun(machine)
    await (await first(run)).typeText('-rf hello')
    const args = calls.at(-1)?.args ?? []
    expect(args.slice(0, 2)).toEqual(['ui', 'text'])
    expect(args.slice(-2)).toEqual(['--', '-rf hello'])
  })

  it('refuses input and capture on a device that is not booted', async () => {
    const { run, calls } = fakeRun(machine)
    const shutdown = (await iosDriver(run).list())[1]
    expect(shutdown?.state).toBe('shutdown')
    await expect(shutdown?.tap(10, 10)).rejects.toThrow(/not booted/)
    await expect(shutdown?.frame()).rejects.toThrow(/not booted/)
    expect(calls).toHaveLength(1)
  })

  it('presses home and enter, and refuses back', async () => {
    const { run, calls } = fakeRun(machine)
    const device = await first(run)
    await device.key('home')
    await device.key('enter')
    expect(calls.at(-2)?.args.slice(0, 3)).toEqual(['ui', 'button', 'HOME'])
    expect(calls.at(-1)?.args.slice(0, 3)).toEqual(['ui', 'key', '40'])
    await expect(device.key('back')).rejects.toThrow(DeviceError)
  })
})
