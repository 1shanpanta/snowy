import { DeviceError } from './types'

export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Start-of-frame markers of a JPEG. They carry the picture size. DHT, JPG and DAC share the range and are skipped. */
const isStartOfFrame = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc

/** Pixel size and type of a PNG or JPEG, read from its header. Throws when the bytes are neither. */
export function imageInfo(data: Buffer): { mime: 'image/png' | 'image/jpeg'; width: number; height: number } {
  if (data.length >= 24 && data.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { mime: 'image/png', width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
  }
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8) {
    let at = 2
    while (at + 4 <= data.length) {
      if (data[at] !== 0xff) break
      const marker = data[at + 1] ?? 0
      if (isStartOfFrame(marker) && at + 9 <= data.length) {
        return { mime: 'image/jpeg', height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) }
      }
      at += 2 + data.readUInt16BE(at + 2)
    }
  }
  throw new DeviceError('The device did not return a picture.')
}
