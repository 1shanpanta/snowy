import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Run } from './exec'
import { imageInfo } from './imagesize'
import {
  DeviceError,
  requireBooted,
  type Device,
  type DeviceDriver,
  type DeviceKey,
  type DeviceState,
  type Frame
} from './types'

export type SdkTools = { adb: string; emulator: string | null }

const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47])

/**
 * Finds adb and the emulator binary. ANDROID_HOME or ANDROID_SDK_ROOT names the SDK, and the
 * default macOS folder is the fallback. Without an SDK, adb is looked up on PATH.
 */
export function locateSdk(env: Record<string, string | undefined>, home: string, exists: (path: string) => boolean): SdkTools {
  const root = env['ANDROID_HOME'] || env['ANDROID_SDK_ROOT'] || join(home, 'Library', 'Android', 'sdk')
  const adb = join(root, 'platform-tools', 'adb')
  const emulator = join(root, 'emulator', 'emulator')
  return { adb: exists(adb) ? adb : 'adb', emulator: exists(emulator) ? emulator : null }
}

export type AdbEntry = { serial: string; state: string }

/** The emulators from `adb devices`. A phone on a cable is not an emulator, so it is left out. */
export function parseAdbDevices(out: string): AdbEntry[] {
  const entries: AdbEntry[] = []
  for (const line of out.split('\n')) {
    const [serial, state] = line.trim().split(/\s+/)
    if (serial?.startsWith('emulator-') && state) entries.push({ serial, state })
  }
  return entries
}

/** AVD names from `emulator -list-avds`. A name has no spaces, so an INFO line is not taken for one. */
export function parseAvdList(out: string): string[] {
  return out
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^[\w.-]+$/.test(line))
}

/** `adb emu avd name` prints the name, then OK. */
export function parseAvdName(out: string): string {
  return out.split('\n')[0]?.trim() ?? ''
}

/** `adb shell getprop sys.boot_completed` prints 1 once the system is up. */
export const parseBootCompleted = (out: string): boolean => out.trim() === '1'

/**
 * `adb shell` joins the arguments and a shell on the device parses them again, so shell characters
 * need a backslash. `input text` reads %s as a space, writes ASCII only, and has no way to type %.
 */
export function escapeInputText(text: string): string {
  if (/[^\x20-\x7e]/.test(text)) throw new DeviceError('Android can type ASCII text only.')
  if (text.includes('%')) throw new DeviceError('Android cannot type the % character.')
  return text.replace(/[^A-Za-z0-9._,:@/=+-]/g, (char) => (char === ' ' ? '%s' : `\\${char}`))
}

const KEYCODES: Record<DeviceKey, string> = { home: 'KEYCODE_HOME', back: 'KEYCODE_BACK', enter: 'KEYCODE_ENTER' }

/** Starts a program that outlives snowy and calls `onExit` when it ends. */
export type Launch = (file: string, args: string[], onExit: () => void) => void

export const launchDetached: Launch = (file, args, onExit) => {
  const child = spawn(file, args, { detached: true, stdio: 'ignore' })
  child.once('exit', onExit)
  child.once('error', onExit)
  child.unref()
}

type Running = { serial: string; booted: boolean }

class AndroidDevice implements Device {
  readonly platform = 'android'
  readonly id: string

  constructor(
    readonly name: string,
    readonly state: DeviceState,
    /** The adb serial of the running emulator, or null when it is not running. */
    private serial: string | null,
    private tools: SdkTools,
    private run: Run,
    private startEmulator: () => void
  ) {
    this.id = `android:${name}`
  }

  async boot() {
    if (this.state !== 'shutdown') throw new DeviceError(`${this.name} is already running.`)
    this.startEmulator()
  }

  async shutdown() {
    await this.run(this.tools.adb, ['-s', this.running(), 'emu', 'kill'])
  }

  async frame(): Promise<Frame> {
    const out = await this.adb(['exec-out', 'screencap', '-p'])
    // With more than one display, screencap prints a warning on stdout before the picture.
    const data = out.subarray(Math.max(0, out.indexOf(PNG_START)))
    return { data, ...imageInfo(data) }
  }

  async tap(x: number, y: number) {
    await this.adb(['shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))])
  }

  async swipe(x1: number, y1: number, x2: number, y2: number, ms: number) {
    const at = [x1, y1, x2, y2].map((n) => String(Math.round(n)))
    await this.adb(['shell', 'input', 'swipe', ...at, String(Math.round(ms))])
  }

  async typeText(text: string) {
    await this.adb(['shell', 'input', 'text', escapeInputText(text)])
  }

  async key(key: DeviceKey) {
    await this.adb(['shell', 'input', 'keyevent', KEYCODES[key]])
  }

  private async adb(args: string[]): Promise<Buffer> {
    requireBooted(this)
    return this.run(this.tools.adb, ['-s', this.running(), ...args])
  }

  private running(): string {
    if (!this.serial) throw new DeviceError(`${this.name} is not running.`)
    return this.serial
  }
}

export function androidDriver(
  run: Run,
  tools: SdkTools = locateSdk(process.env, homedir(), existsSync),
  launch: Launch = launchDetached
): DeviceDriver {
  /** AVDs that snowy started and that have not shown up in adb yet. */
  const starting = new Set<string>()

  const start = (avd: string, emulator: string) => () => {
    starting.add(avd)
    // No window and no audio, so the emulator never takes focus.
    launch(emulator, ['-avd', avd, '-no-window', '-no-audio'], () => starting.delete(avd))
  }

  /** The AVD behind each running emulator. An emulator that cannot answer is skipped, not fatal to the list. */
  async function running(): Promise<Map<string, Running>> {
    const entries = parseAdbDevices((await run(tools.adb, ['devices'])).toString()).filter((e) => e.state === 'device')
    const named = await Promise.allSettled(
      entries.map(async ({ serial }) => {
        const name = parseAvdName((await run(tools.adb, ['-s', serial, 'emu', 'avd', 'name'])).toString())
        const booted = parseBootCompleted((await run(tools.adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'])).toString())
        return { name, serial, booted }
      })
    )
    const byName = new Map<string, Running>()
    for (const result of named) {
      if (result.status === 'fulfilled') byName.set(result.value.name, { serial: result.value.serial, booted: result.value.booted })
    }
    return byName
  }

  return {
    platform: 'android',
    async list() {
      const { emulator } = tools
      if (!emulator) throw new DeviceError('The Android emulator was not found. Set ANDROID_HOME to the SDK folder.')
      const avds = parseAvdList((await run(emulator, ['-list-avds'])).toString())
      const up = await running()
      return avds.map((name) => {
        const live = up.get(name)
        if (live) starting.delete(name)
        const state: DeviceState = live?.booted ? 'booted' : live || starting.has(name) ? 'booting' : 'shutdown'
        return new AndroidDevice(name, state, live?.serial ?? null, tools, run, start(name, emulator))
      })
    }
  }
}
