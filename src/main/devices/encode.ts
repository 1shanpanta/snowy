import { nativeImage } from 'electron'
import type { Encode } from './shot'
import { DeviceError } from './types'

export const encodeJpeg: Encode = (frame, quality, scale) => {
  let image = nativeImage.createFromBuffer(frame.data)
  if (image.isEmpty()) throw new DeviceError('The device picture could not be read.')
  if (scale !== 1) {
    image = image.resize({ width: Math.round(frame.width * scale), height: Math.round(frame.height * scale), quality: 'good' })
  }
  const { width, height } = image.getSize()
  return { data: image.toJPEG(Math.round(quality)), mime: 'image/jpeg', width, height }
}
