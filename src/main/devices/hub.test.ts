import { describe, expect, it, vi } from 'vitest'
import { DeviceHub } from './hub'
import { DeviceError, type Device, type DeviceDriver, type Platform } from './types'

const device = (id: string) => ({ id }) as unknown as Device
const working = (platform: Platform, ...ids: string[]): DeviceDriver => ({ platform, list: async () => ids.map(device) })
const failing = (platform: Platform, error: Error): DeviceDriver => ({
  platform,
  list: async () => {
    throw error
  }
})

describe('DeviceHub', () => {
  it('joins the devices of every platform', async () => {
    const hub = new DeviceHub([working('ios', 'ios:a'), working('android', 'android:b')])
    const { devices, problems } = await hub.list()
    expect(devices.map((d) => d.id)).toEqual(['ios:a', 'android:b'])
    expect(problems).toEqual([])
  })

  it('keeps one platform when the other cannot be read, and says why', async () => {
    const hub = new DeviceHub([working('ios', 'ios:a'), failing('android', new DeviceError('The Android emulator was not found.'))])
    const { devices, problems } = await hub.list()
    expect(devices.map((d) => d.id)).toEqual(['ios:a'])
    expect(problems).toEqual(['Android: The Android emulator was not found.'])
  })

  it('hides the text of an unexpected error, and logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const hub = new DeviceHub([failing('ios', new Error('secret path /Users/someone'))])
    const { problems } = await hub.list()
    expect(problems).toEqual(['iOS: could not read the device list.'])
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })

  it('finds a device by id', async () => {
    const hub = new DeviceHub([working('ios', 'ios:a', 'ios:b')])
    expect((await hub.get('ios:b'))?.id).toBe('ios:b')
    expect(await hub.get('ios:zzz')).toBeUndefined()
  })
})
