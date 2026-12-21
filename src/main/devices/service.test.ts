import { describe, expect, it, vi } from 'vitest'
import type { DeviceFailure, DeviceFrame } from '../../shared/devices'
import { DeviceHub } from './hub'
import { DeviceService } from './service'
import type { Encode } from './shot'
import { DeviceError, type Device, type DeviceDriver, type DeviceState, type Frame } from './types'

const JPEG: Frame = { data: Buffer.from('jpeg'), mime: 'image/jpeg', width: 1206, height: 2622 }
const PNG: Frame = { data: Buffer.from('png'), mime: 'image/png', width: 1080, height: 2400 }

class FakeDevice {
  readonly platform = 'ios' as const
  captures = 0
  taps: [number, number][] = []
  fail: Error | null = null

  constructor(
    readonly id: string,
    readonly name: string,
    readonly state: DeviceState,
    private picture: Frame = JPEG
  ) {}

  async frame() {
    this.captures += 1
    if (this.fail) throw this.fail
    return this.picture
  }

  async tap(x: number, y: number) {
    this.taps.push([x, y])
  }

  async boot() {}
  async shutdown() {}
  async swipe() {}
  async typeText() {}
  async key() {}
}

function setup(devices: FakeDevice[]) {
  let lists = 0
  const driver: DeviceDriver = {
    platform: 'ios',
    async list() {
      lists += 1
      return devices as unknown as Device[]
    }
  }
  const frames: DeviceFrame[] = []
  const failures: DeviceFailure[] = []
  const encoded: Frame[] = []
  const encode: Encode = (frame) => {
    encoded.push(frame)
    return { data: Buffer.from('encoded'), mime: 'image/jpeg', width: 540, height: 1200 }
  }
  const service = new DeviceService(new DeviceHub([driver]), encode, {
    frame: (frame) => void frames.push(frame),
    failure: (failure) => void failures.push(failure)
  })
  return { service, frames, failures, encoded, lists: () => lists }
}

describe('DeviceService live view', () => {
  it('streams frames of a booted device with the device pixel size, until the panel closes', async () => {
    const phone = new FakeDevice('ios:a', 'hot-a', 'booted')
    const { service, frames } = setup([phone])
    await service.watch('ios:a')
    await vi.waitFor(() => expect(frames.length).toBeGreaterThan(0))
    expect(frames[0]).toMatchObject({ id: 'ios:a', mime: 'image/jpeg', width: 1206, deviceWidth: 1206, deviceHeight: 2622 })
    expect(frames[0]?.latencyMs).toBeGreaterThanOrEqual(0)
    await service.watch(null)
    const seen = phone.captures
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(phone.captures).toBe(seen)
  })

  it('shows a PNG as a smaller JPEG, but keeps the device pixels for input', async () => {
    const phone = new FakeDevice('android:b', 'hot-b', 'booted', PNG)
    const { service, frames, encoded } = setup([phone])
    await service.watch('android:b')
    await vi.waitFor(() => expect(frames.length).toBeGreaterThan(0))
    await service.watch(null)
    expect(encoded[0]).toBe(PNG)
    expect(frames[0]).toMatchObject({ mime: 'image/jpeg', width: 540, deviceWidth: 1080, deviceHeight: 2400 })
  })

  it('keeps the live view going when a shutdown fails', async () => {
    const phone = new FakeDevice('ios:a', 'hot-a', 'booted')
    phone.shutdown = async () => {
      throw new DeviceError('xcrun timed out.')
    }
    const { service } = setup([phone])
    await service.watch('ios:a')
    await vi.waitFor(() => expect(phone.captures).toBeGreaterThan(0))
    await expect(service.shutdown('ios:a')).rejects.toThrow('timed out')
    const before = phone.captures
    await vi.waitFor(() => expect(phone.captures).toBeGreaterThan(before))
    await service.watch(null)
  })

  it('stops the capture when a shutdown works', async () => {
    const phone = new FakeDevice('ios:a', 'hot-a', 'booted')
    const { service } = setup([phone])
    await service.watch('ios:a')
    await vi.waitFor(() => expect(phone.captures).toBeGreaterThan(0))
    await service.shutdown('ios:a')
    const seen = phone.captures
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(phone.captures).toBe(seen)
  })

  it('does not capture a device that is shut down', async () => {
    const phone = new FakeDevice('ios:a', 'hot-a', 'shutdown')
    const { service } = setup([phone])
    await service.watch('ios:a')
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(phone.captures).toBe(0)
  })

  it('drops a watch that a newer watch overtook', async () => {
    const first = new FakeDevice('ios:a', 'hot-a', 'booted')
    const second = new FakeDevice('ios:b', 'hot-b', 'booted')
    const { service, frames } = setup([first, second])
    await Promise.all([service.watch('ios:a'), service.watch('ios:b')])
    await vi.waitFor(() => expect(frames.length).toBeGreaterThan(0))
    await service.watch(null)
    expect(first.captures).toBe(0)
    expect(frames.every((frame) => frame.id === 'ios:b')).toBe(true)
  })

  it('reports a failed capture with a readable message', async () => {
    const phone = new FakeDevice('ios:a', 'hot-a', 'booted')
    phone.fail = new DeviceError('simctl failed: device is gone')
    const { service, failures } = setup([phone])
    await service.watch('ios:a')
    await vi.waitFor(() => expect(failures.length).toBeGreaterThan(0))
    await service.watch(null)
    expect(failures[0]).toEqual({ id: 'ios:a', message: 'simctl failed: device is gone' })
  })

  it('sends a tap to the watched device without listing devices again', async () => {
    const phone = new FakeDevice('ios:a', 'hot-a', 'booted')
    const { service, lists } = setup([phone])
    await service.watch('ios:a')
    const before = lists()
    await service.tap('ios:a', 10, 20)
    await service.watch(null)
    expect(phone.taps).toEqual([[10, 20]])
    expect(lists()).toBe(before)
  })
})

describe('DeviceService agent access', () => {
  it('lists and allows only the devices the user opened in the panel', async () => {
    const opened = new FakeDevice('ios:a', 'hot-a', 'shutdown')
    const other = new FakeDevice('ios:b', 'hot-b', 'booted')
    const { service } = setup([opened, other])
    expect(await service.openedDevices()).toEqual([])
    await expect(service.agentDevice('ios:a')).rejects.toThrow(/not opened/)
    await service.watch('ios:a')
    expect((await service.openedDevices()).map((d) => d.id)).toEqual(['ios:a'])
    await expect(service.agentDevice('ios:a')).resolves.toBe(opened)
    await expect(service.agentDevice('ios:b')).rejects.toThrow(/not opened/)
  })
})
