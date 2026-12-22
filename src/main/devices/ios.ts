import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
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

/** HID keyboard usage code of Return, for `idb ui key`. */
const RETURN_KEY = '40'

export type SimDevice = { udid: string; name: string; state: DeviceState }

const SIM_STATES: Record<string, DeviceState> = { Shutdown: 'shutdown', Booting: 'booting', Booted: 'booted' }

/** The available iOS devices from `xcrun simctl list devices --json`. Other runtimes (watchOS, tvOS) are left out. */
export function parseSimctlList(json: string): SimDevice[] {
  const parsed = JSON.parse(json) as { devices?: Record<string, { udid: string; name: string; state: string; isAvailable?: boolean }[]> }
  const found: SimDevice[] = []
  for (const [runtime, devices] of Object.entries(parsed.devices ?? {})) {
    if (!/SimRuntime\.iOS-/.test(runtime)) continue
    for (const device of devices) {
      if (device.isAvailable === false) continue
      found.push({ udid: device.udid, name: device.name, state: SIM_STATES[device.state] ?? 'shutdown' })
    }
  }
  return found
}

/** Pixels per point, from `idb describe --json`. A tap takes points, a frame is in pixels. */
export function parseDensity(json: string): number {
  const density = (JSON.parse(json) as { screen_dimensions?: { density?: number } }).screen_dimensions?.density
  if (typeof density !== 'number' || density <= 0) throw new DeviceError('idb did not report the screen density.')
  return density
}

/** `idb ui tap` and `swipe` read whole numbers only. Rounding down keeps the last pixel on the screen. */
const points = (pixels: number, density: number) => String(Math.floor(pixels / density))

class IosDevice implements Device {
  readonly platform = 'ios'
  readonly id: string
  readonly name: string
  readonly state: DeviceState

  constructor(
    private sim: SimDevice,
    private run: Run,
    private densities: Map<string, number>
  ) {
    this.id = `ios:${sim.udid}`
    this.name = sim.name
    this.state = sim.state
  }

  // `simctl boot` starts the simulator without Simulator.app, so no window opens.
  async boot() {
    await this.run('xcrun', ['simctl', 'boot', this.sim.udid], { timeoutMs: 120_000 })
  }

  async shutdown() {
    await this.run('xcrun', ['simctl', 'shutdown', this.sim.udid], { timeoutMs: 60_000 })
  }

  async frame(): Promise<Frame> {
    requireBooted(this)
    // `simctl io screenshot` cannot write to stdout: a path of `-` makes it save a file named `-` in the current folder.
    const folder = await mkdtemp(join(tmpdir(), 'snowy-frame-'))
    try {
      const file = join(folder, 'frame.jpg')
      await this.run('xcrun', ['simctl', 'io', this.sim.udid, 'screenshot', '--type=jpeg', file])
      const data = await readFile(file)
      return { data, ...imageInfo(data) }
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  }

  async tap(x: number, y: number) {
    const density = await this.density()
    await this.idb(['ui', 'tap', points(x, density), points(y, density)])
  }

  async swipe(x1: number, y1: number, x2: number, y2: number, ms: number) {
    const density = await this.density()
    const from = [points(x1, density), points(y1, density)]
    const to = [points(x2, density), points(y2, density)]
    await this.idb(['ui', 'swipe', '--duration', String(ms / 1000), ...from, ...to])
  }

  async typeText(text: string) {
    // After `--` a text that starts with a dash is still text.
    await this.idb(['ui', 'text'], ['--', text])
  }

  async key(key: DeviceKey) {
    if (key === 'home') await this.idb(['ui', 'button', 'HOME'])
    else if (key === 'enter') await this.idb(['ui', 'key', RETURN_KEY])
    else throw new DeviceError('iOS has no back key. Swipe from the left edge instead.')
  }

  /**
   * `describe` reports the screen density and starts the companion process that the other idb
   * commands talk to. They do not start it, so it runs once for each device before any input.
   */
  private async density(): Promise<number> {
    requireBooted(this)
    const known = this.densities.get(this.sim.udid)
    if (known) return known
    const described = await this.run('idb', ['describe', '--json', '--udid', this.sim.udid])
    const density = parseDensity(described.toString())
    this.densities.set(this.sim.udid, density)
    return density
  }

  private async idb(command: string[], tail: string[] = []): Promise<Buffer> {
    await this.density()
    // Only flags that every idb release has, so the driver works with the upstream tool too.
    return this.run('idb', [...command, '--udid', this.sim.udid, ...tail])
  }
}

export function iosDriver(run: Run): DeviceDriver {
  const densities = new Map<string, number>()
  return {
    platform: 'ios',
    async list() {
      const out = await run('xcrun', ['simctl', 'list', 'devices', '--json'])
      return parseSimctlList(out.toString()).map((sim) => new IosDevice(sim, run, densities))
    }
  }
}
