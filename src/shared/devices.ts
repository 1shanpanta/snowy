/** What the window and the main process both know about devices. No Node or Electron types here. */
export type Platform = 'ios' | 'android'

export type DeviceState = 'shutdown' | 'booting' | 'booted'

export type DeviceKey = 'home' | 'back' | 'enter'

/** A device as a list shows it. The id is `<platform>:<native id>`. */
export type DeviceInfo = { id: string; platform: Platform; name: string; state: DeviceState }

export const PLATFORM_NAME: Record<Platform, string> = { ios: 'iOS', android: 'Android' }

/** The devices of every platform that could be read, and one line `<name>: <why>` for each that could not. */
export type DeviceList = { devices: DeviceInfo[]; problems: string[] }

/**
 * One live frame. `width` and `height` are the picture. `deviceWidth` and `deviceHeight` are the
 * device pixels that a tap or swipe uses, so a click maps to `x / width * deviceWidth`.
 */
export type DeviceFrame = {
  id: string
  data: Uint8Array
  mime: string
  width: number
  height: number
  deviceWidth: number
  deviceHeight: number
  fps: number
  latencyMs: number
}

export type DeviceFailure = { id: string; message: string }

/** Every call that changes a device resolves to an error text, or null when it worked. */
export type DevicesApi = {
  list(): Promise<DeviceList>
  boot(id: string): Promise<string | null>
  shutdown(id: string): Promise<string | null>
  /** Opens a device in the panel and streams its frames while it is booted. Null closes the view. */
  watch(id: string | null): Promise<string | null>
  tap(id: string, x: number, y: number): Promise<string | null>
  swipe(id: string, x1: number, y1: number, x2: number, y2: number, ms: number): Promise<string | null>
  key(id: string, key: DeviceKey): Promise<string | null>
  onFrame(cb: (frame: DeviceFrame) => void): () => void
  onFailure(cb: (failure: DeviceFailure) => void): () => void
}
