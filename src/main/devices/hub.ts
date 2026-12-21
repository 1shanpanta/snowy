import { androidDriver } from './android'
import { run } from './exec'
import { iosDriver } from './ios'
import { DeviceError, type Device, type DeviceDriver } from './types'

const PLATFORM_NAME = { ios: 'iOS', android: 'Android' } as const

/** Every platform behind one list. A platform that cannot be read shows as a problem and does not hide the other. */
export class DeviceHub {
  constructor(private drivers: DeviceDriver[]) {}

  async list(): Promise<{ devices: Device[]; problems: string[] }> {
    const read = await Promise.all(
      this.drivers.map(async (driver): Promise<{ driver: DeviceDriver; found: Device[] } | { driver: DeviceDriver; error: unknown }> => {
        try {
          return { driver, found: await driver.list() }
        } catch (error) {
          return { driver, error }
        }
      })
    )
    const devices: Device[] = []
    const problems: string[] = []
    for (const entry of read) {
      if ('found' in entry) {
        devices.push(...entry.found)
        continue
      }
      const platform = PLATFORM_NAME[entry.driver.platform]
      if (entry.error instanceof DeviceError) problems.push(`${platform}: ${entry.error.message}`)
      else {
        console.error(`${platform} device list failed`, entry.error)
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
