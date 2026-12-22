import type { DeviceFailure, DeviceFrame, DeviceInfo, DeviceKey, DeviceList } from '../../shared/devices'
import { FrameStream } from './frames'
import type { DeviceHub } from './hub'
import { takeShot, type AgentShot, type Encode } from './shot'
import { DeviceError, type Device, type Frame } from './types'

/** Where the live frames and failures go: the window. */
export type Sink = { frame(frame: DeviceFrame): void; failure(failure: DeviceFailure): void }

const PANEL_JPEG_QUALITY = 70

const info = ({ id, platform, name, state }: DeviceInfo): DeviceInfo => ({ id, platform, name, state })

/**
 * The device side of the app, with no Electron in it. The panel opens a device and watches it.
 * A device the user opened in the panel is the only kind an agent may reach.
 */
export class DeviceService {
  private opened = new Set<string>()
  private watched: Device | null = null
  private stream: FrameStream<{ raw: Frame; shown: Frame }> | null = null
  /** A watch that finds a newer one when its device lookup returns drops out. */
  private generation = 0

  constructor(
    private hub: DeviceHub,
    private encode: Encode,
    private sink: Sink
  ) {}

  async list(): Promise<DeviceList> {
    const { devices, problems } = await this.hub.list()
    return { devices: devices.map(info), problems }
  }

  async boot(id: string): Promise<void> {
    await (await this.find(id)).boot()
  }

  async shutdown(id: string): Promise<void> {
    // The capture pauses, so a device on its way down reports no failure.
    const stream = this.watched?.id === id ? this.stream : null
    stream?.stop()
    try {
      await (await this.find(id)).shutdown()
    } catch (error) {
      if (this.stream === stream) stream?.start()
      throw error
    }
    if (this.stream === stream) this.stopStream()
  }

  /**
   * Opens a device in the panel. Frames flow while it is booted. Call again when its state changes,
   * and with null when the panel closes, which stops the capture.
   */
  async watch(id: string | null): Promise<void> {
    const turn = ++this.generation
    this.stopStream()
    if (id === null) return
    const device = await this.find(id)
    if (turn !== this.generation) return
    this.opened.add(id)
    if (device.state !== 'booted') return
    this.watched = device
    this.stream = new FrameStream(
      async () => {
        const raw = await device.frame()
        return { raw, shown: raw.mime === 'image/jpeg' ? raw : this.encode(raw, PANEL_JPEG_QUALITY, 1) }
      },
      ({ raw, shown }, stats) =>
        this.sink.frame({
          id,
          data: shown.data,
          mime: shown.mime,
          width: shown.width,
          height: shown.height,
          deviceWidth: raw.width,
          deviceHeight: raw.height,
          ...stats
        }),
      (error) => {
        if (!(error instanceof DeviceError)) console.error('device frame failed', error)
        this.sink.failure({ id, message: error instanceof DeviceError ? error.message : 'Could not read the screen.' })
      }
    )
    this.stream.start()
  }

  /** Input from the panel. It uses the device being watched, so a tap does not wait for a device list. */
  async tap(id: string, x: number, y: number): Promise<void> {
    await (await this.forInput(id)).tap(x, y)
  }

  async swipe(id: string, x1: number, y1: number, x2: number, y2: number, ms: number): Promise<void> {
    await (await this.forInput(id)).swipe(x1, y1, x2, y2, ms)
  }

  async key(id: string, key: DeviceKey): Promise<void> {
    await (await this.forInput(id)).key(key)
  }

  /** The devices the user has opened in the panel, with their state now. */
  async openedDevices(): Promise<DeviceInfo[]> {
    const { devices } = await this.hub.list()
    return devices.filter((device) => this.opened.has(device.id)).map(info)
  }

  /** The device an agent asked for, only if the user opened it in the panel. */
  async agentDevice(id: string): Promise<Device> {
    if (!this.opened.has(id)) {
      throw new DeviceError('The user has not opened that device in snowy. Call device_list to see the devices you may use.')
    }
    return this.find(id)
  }

  screenshot(device: Device): Promise<AgentShot> {
    return takeShot(device, this.encode)
  }

  stop(): void {
    this.generation += 1
    this.stopStream()
  }

  private stopStream(): void {
    this.stream?.stop()
    this.stream = null
    this.watched = null
  }

  private async find(id: string): Promise<Device> {
    const device = await this.hub.get(id)
    if (!device) throw new DeviceError('That device no longer exists.')
    return device
  }

  private async forInput(id: string): Promise<Device> {
    return this.watched?.id === id ? this.watched : this.find(id)
  }
}
