import { PLATFORM_NAME } from '../../shared/devices'
import { androidDriver } from './android'
import { run } from './exec'
import { iosDriver } from './ios'
import { DeviceError, type Device, type DeviceDriver } from './types'

/** Every platform behind one list. A platform that cannot be read shows as a problem and does not hide the other. */
export class DeviceHub {
  constructor(private drivers: DeviceDriver[]) {}

  async list(): Promise<{ devices: Device[]; problems: string[] }> {
    const read = await Promise.allSettled(this.drivers.map((driver) => driver.list()))
    const devices: Device[] = []
    const problems: string[] = []
    for (const [at, driver] of this.drivers.entries()) {
      const result = read[at]!
      if (result.status === 'fulfilled') {
        devices.push(...result.value)
        continue
      }
      const platform = PLATFORM_NAME[driver.platform]
      if (result.reason instanceof DeviceError) problems.push(`${platform}: ${result.reason.message}`)
      else {
        console.error(`${platform} device list failed`, result.reason)
        problems.push(`${platform}: could not read the device list.`)
      }
    }
    return { devices, problems }
  }

  async get(id: string): Promise<Device | undefined> {
    return (await this.list()).devices.find((device) => device.id === id)
  }
}

export const realHub = (): DeviceHub => new DeviceHub([iosDriver(run), androidDriver(run)])
