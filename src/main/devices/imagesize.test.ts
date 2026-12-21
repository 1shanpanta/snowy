import { describe, expect, it } from 'vitest'
import { imageInfo } from './imagesize'
import { DeviceError } from './types'

/** The first bytes of a 1080 x 2400 PNG: signature, then an IHDR chunk. */
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from([0, 0, 0, 13]),
  Buffer.from('IHDR'),
  Buffer.from([0, 0, 0x04, 0x38]),
  Buffer.from([0, 0, 0x09, 0x60]),
  Buffer.from([8, 6, 0, 0, 0])
])

/** A JPEG with a JFIF header (APP0) and a DHT table before the start-of-frame, 1206 x 2622. */
const jpeg = Buffer.concat([
  Buffer.from([0xff, 0xd8]),
  Buffer.from([0xff, 0xe0, 0x00, 0x10]),
  Buffer.alloc(14),
  Buffer.from([0xff, 0xc4, 0x00, 0x04, 0x00, 0x00]),
  Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x0a, 0x3e, 0x04, 0xb6, 0x03]),
  Buffer.alloc(9)
])

describe('imageInfo', () => {
  it('reads a PNG header', () => {
    expect(imageInfo(png)).toEqual({ mime: 'image/png', width: 1080, height: 2400 })
  })

  it('walks past other JPEG segments to the frame header', () => {
    expect(imageInfo(jpeg)).toEqual({ mime: 'image/jpeg', width: 1206, height: 2622 })
  })

  it('rejects bytes that are not a picture', () => {
    expect(() => imageInfo(Buffer.from('not an image at all, just text'))).toThrow(DeviceError)
    expect(() => imageInfo(Buffer.alloc(0))).toThrow(DeviceError)
  })
})
