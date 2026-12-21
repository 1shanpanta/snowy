export type Platform = 'ios' | 'android'

export type DeviceState = 'shutdown' | 'booting' | 'booted'

export type DeviceKey = 'home' | 'back' | 'enter'

/** One picture of the screen. `width` and `height` are device pixels. */
export type Frame = { data: Buffer; mime: 'image/jpeg' | 'image/png'; width: number; height: number }

/** A device as a list shows it. The id is `<platform>:<native id>`. */
export type DeviceInfo = { id: string; platform: Platform; name: string; state: DeviceState }

/**
 * An iOS Simulator or an Android emulator behind one interface. Input is in device pixels,
 * the size of `frame()`. A driver converts when its tool wants another unit.
 */
export interface Device extends DeviceInfo {
  boot(): Promise<void>
  shutdown(): Promise<void>
  /** One capture of the screen, for the live view and for an agent screenshot. Needs a booted device. */
  frame(): Promise<Frame>
  tap(x: number, y: number): Promise<void>
  swipe(x1: number, y1: number, x2: number, y2: number, ms: number): Promise<void>
  typeText(text: string): Promise<void>
  key(key: DeviceKey): Promise<void>
}

/** Lists the devices of one platform. A missing toolchain throws a DeviceError. */
export type DeviceDriver = { platform: Platform; list(): Promise<Device[]> }

/** An error with a message the user or an agent can read and act on. */
export class DeviceError extends Error {}

/** Input and capture need a running device. A clear message beats the tool's own error. */
export function requireBooted(device: DeviceInfo): void {
  if (device.state !== 'booted') throw new DeviceError(`${device.name} is not booted. Boot it first.`)
}
