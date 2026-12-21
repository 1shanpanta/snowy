import { describe, expect, it } from 'vitest'
import {
  androidDriver,
  escapeInputText,
  locateSdk,
  parseAdbDevices,
  parseAvdList,
  parseAvdName,
  parseBootCompleted,
  type Launch,
  type SdkTools
} from './android'
import type { Run } from './exec'
import { DeviceError } from './types'

/** `adb devices` output: a header, two emulators and a phone on a cable. */
const ADB_DEVICES = 'List of devices attached\nemulator-5554\tdevice\nemulator-5556\toffline\nR58M12ABCDE\tdevice\n\n'

/** `emulator -list-avds` output with a log line mixed in. */
const AVD_LIST = 'hot-a\nhot-b\nINFO    | Storing crashdata in: /tmp/crash, detection is enabled for process: 4242\n'

/** A 1080 x 2400 PNG header. */
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]),
  Buffer.from('IHDR'),
  Buffer.from([0, 0, 0x04, 0x38, 0, 0, 0x09, 0x60, 8, 6, 0, 0, 0])
])

const TOOLS: SdkTools = { adb: '/sdk/adb', emulator: '/sdk/emulator' }

type Call = { file: string; args: string[] }

/** A fake of the machine: `emulators` maps a serial to its AVD name and whether it finished booting. */
function fakeMachine(emulators: Record<string, { avd: string; booted: boolean }>) {
  const calls: Call[] = []
  const launched: { file: string; args: string[]; onExit: () => void }[] = []
  const run: Run = async (file, args) => {
    calls.push({ file, args })
    if (args[0] === '-list-avds') return Buffer.from(AVD_LIST)
    if (args[0] === 'devices') {
      const lines = Object.keys(emulators).map((serial) => `${serial}\tdevice`)
      return Buffer.from(`List of devices attached\n${lines.join('\n')}\n`)
    }
    const emulator = emulators[args[1] ?? '']
    if (args.includes('avd')) return Buffer.from(`${emulator?.avd}\r\nOK\r\n`)
    if (args.includes('getprop')) return Buffer.from(emulator?.booted ? '1\n' : '\n')
    if (args.includes('exec-out')) return PNG
    return Buffer.alloc(0)
  }
  const launch: Launch = (file, args, onExit) => void launched.push({ file, args, onExit })
  return { run, calls, launched, driver: () => androidDriver(run, TOOLS, launch) }
}

describe('parsers', () => {
  it('keeps emulators and drops a phone on a cable', () => {
    expect(parseAdbDevices(ADB_DEVICES)).toEqual([
      { serial: 'emulator-5554', state: 'device' },
      { serial: 'emulator-5556', state: 'offline' }
    ])
  })

  it('keeps AVD names and drops log lines', () => {
    expect(parseAvdList(AVD_LIST)).toEqual(['hot-a', 'hot-b'])
  })

  it('reads the AVD name before OK', () => {
    expect(parseAvdName('hot-b\r\nOK\r\n')).toBe('hot-b')
  })

  it('reads boot completion', () => {
    expect(parseBootCompleted('1\n')).toBe(true)
    expect(parseBootCompleted('\n')).toBe(false)
  })
})

describe('locateSdk', () => {
  const exists = (found: string[]) => (path: string) => found.includes(path)

  it('takes ANDROID_HOME first', () => {
    const tools = locateSdk({ ANDROID_HOME: '/sdk' }, '/home/u', exists(['/sdk/platform-tools/adb', '/sdk/emulator/emulator']))
    expect(tools).toEqual({ adb: '/sdk/platform-tools/adb', emulator: '/sdk/emulator/emulator' })
  })

  it('falls back to the default macOS folder, then to adb on PATH', () => {
    const home = '/Users/u'
    const standard = '/Users/u/Library/Android/sdk/emulator/emulator'
    expect(locateSdk({}, home, exists([standard]))).toEqual({ adb: 'adb', emulator: standard })
    expect(locateSdk({}, home, exists([]))).toEqual({ adb: 'adb', emulator: null })
  })
})

describe('escapeInputText', () => {
  it('turns a space into %s and escapes shell characters', () => {
    expect(escapeInputText('a b&c')).toBe('a%sb\\&c')
    expect(escapeInputText("it's $HOME")).toBe("it\\'s%s\\$HOME")
  })

  it('leaves plain characters alone', () => {
    expect(escapeInputText('user@mail.com')).toBe('user@mail.com')
  })

  it('refuses what input text cannot type', () => {
    expect(() => escapeInputText('100%')).toThrow(DeviceError)
    expect(() => escapeInputText('caf\u00e9')).toThrow(DeviceError)
  })
})

describe('Android driver', () => {
  it('says which AVD is booted, booting or off', async () => {
    const machine = fakeMachine({ 'emulator-5554': { avd: 'hot-b', booted: true } })
    const devices = await machine.driver().list()
    expect(devices.map((d) => [d.id, d.platform, d.name, d.state])).toEqual([
      ['android:hot-a', 'android', 'hot-a', 'shutdown'],
      ['android:hot-b', 'android', 'hot-b', 'booted']
    ])
    const booting = fakeMachine({ 'emulator-5554': { avd: 'hot-a', booted: false } })
    expect((await booting.driver().list())[0]?.state).toBe('booting')
  })

  it('fails with a clear message when the emulator binary is missing', async () => {
    const machine = fakeMachine({})
    await expect(androidDriver(machine.run, { adb: 'adb', emulator: null }).list()).rejects.toThrow(/ANDROID_HOME/)
  })

  it('starts a headless emulator and shows booting until it exits or appears in adb', async () => {
    const machine = fakeMachine({})
    const driver = machine.driver()
    await (await driver.list())[0]?.boot()
    expect(machine.launched[0]).toMatchObject({ file: '/sdk/emulator', args: ['-avd', 'hot-a', '-no-window', '-no-audio'] })
    expect((await driver.list())[0]?.state).toBe('booting')
    machine.launched[0]?.onExit()
    expect((await driver.list())[0]?.state).toBe('shutdown')
  })

  it('refuses to boot a device that is already running', async () => {
    const machine = fakeMachine({ 'emulator-5554': { avd: 'hot-a', booted: true } })
    await expect((await machine.driver().list())[0]?.boot()).rejects.toThrow(/already running/)
    expect(machine.launched).toHaveLength(0)
  })

  it('sends input to the serial of its own emulator, in whole pixels', async () => {
    const machine = fakeMachine({
      'emulator-5554': { avd: 'hot-a', booted: true },
      'emulator-5558': { avd: 'hot-b', booted: true }
    })
    const [, hotB] = await machine.driver().list()
    await hotB?.tap(100.4, 200.6)
    await hotB?.swipe(1, 2, 3, 4, 300)
    await hotB?.typeText('a b')
    await hotB?.key('back')
    const input = machine.calls.filter((c) => c.args.includes('input')).map((c) => c.args)
    expect(input).toEqual([
      ['-s', 'emulator-5558', 'shell', 'input', 'tap', '100', '201'],
      ['-s', 'emulator-5558', 'shell', 'input', 'swipe', '1', '2', '3', '4', '300'],
      ['-s', 'emulator-5558', 'shell', 'input', 'text', 'a%sb'],
      ['-s', 'emulator-5558', 'shell', 'input', 'keyevent', 'KEYCODE_BACK']
    ])
  })

  it('captures a PNG frame with its pixel size', async () => {
    const machine = fakeMachine({ 'emulator-5554': { avd: 'hot-a', booted: true } })
    const frame = await (await machine.driver().list())[0]?.frame()
    expect(frame).toMatchObject({ mime: 'image/png', width: 1080, height: 2400 })
  })

  it('reads a frame when screencap prints its multiple-display warning before the PNG', async () => {
    const machine = fakeMachine({ 'emulator-5554': { avd: 'hot-a', booted: true } })
    const warning = Buffer.from('[Warning] Multiple displays were found, but no display id was specified!\n')
    const run: Run = async (file, args) => {
      const out = await machine.run(file, args)
      return args.includes('exec-out') ? Buffer.concat([warning, out]) : out
    }
    const [device] = await androidDriver(run, TOOLS).list()
    const frame = await device?.frame()
    expect(frame).toMatchObject({ mime: 'image/png', width: 1080, height: 2400 })
    expect(frame?.data.equals(PNG)).toBe(true)
  })

  it('refuses input on a device that is not booted, and shutdown on one that is not running', async () => {
    const machine = fakeMachine({})
    const [off] = await machine.driver().list()
    const before = machine.calls.length
    await expect(off?.tap(1, 1)).rejects.toThrow(/not booted/)
    await expect(off?.shutdown()).rejects.toThrow(/not running/)
    expect(machine.calls).toHaveLength(before)
  })

  it('kills a running emulator through the console', async () => {
    const machine = fakeMachine({ 'emulator-5554': { avd: 'hot-a', booted: true } })
    await (await machine.driver().list())[0]?.shutdown()
    expect(machine.calls.at(-1)?.args).toEqual(['-s', 'emulator-5554', 'emu', 'kill'])
  })
})
