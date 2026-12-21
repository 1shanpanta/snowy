import { describe, expect, it } from 'vitest'
import { takeShot, type Encode } from './shot'
import { DeviceError, type Device, type Frame } from './types'

const RAW: Frame = { data: Buffer.from('raw'), mime: 'image/png', width: 1000, height: 2000 }

const device = { frame: async () => RAW } as unknown as Device

/** An encoder whose output grows with quality and scale, like a real one. `bytes` is the size at full quality. */
function encoder(bytes: number): { encode: Encode; steps: [number, number][] } {
  const steps: [number, number][] = []
  const encode: Encode = (frame, quality, scale) => {
    steps.push([quality, scale])
    const size = Math.round(bytes * (quality / 70) * scale * scale)
    return { data: Buffer.alloc(size), mime: 'image/jpeg', width: Math.round(frame.width * scale), height: Math.round(frame.height * scale) }
  }
  return { encode, steps }
}

describe('takeShot', () => {
  it('returns the first step that fits, with the picture size and the device size', async () => {
    const { encode, steps } = encoder(100_000)
    const shot = await takeShot(device, encode)
    expect(steps).toEqual([[70, 1]])
    expect(shot).toMatchObject({ width: 1000, height: 2000, deviceWidth: 1000, deviceHeight: 2000 })
    expect(Buffer.from(shot.image, 'base64')).toHaveLength(100_000)
  })

  it('shrinks the picture until it fits, and still reports the device size', async () => {
    const { encode, steps } = encoder(900_000)
    const shot = await takeShot(device, encode)
    expect(steps.length).toBeGreaterThan(1)
    expect(shot.width).toBeLessThan(1000)
    expect(shot).toMatchObject({ deviceWidth: 1000, deviceHeight: 2000 })
    expect(shot.image.length).toBeLessThanOrEqual(700_000)
  })

  it('throws when no step is small enough', async () => {
    const { encode } = encoder(20_000_000)
    await expect(takeShot(device, encode)).rejects.toThrow(DeviceError)
  })
})
