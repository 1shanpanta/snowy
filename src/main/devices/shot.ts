import { MAX_IMAGE_BASE64, SHOT_STEPS } from '../agent/cdp'
import { DeviceError, type Device, type Frame } from './types'

/** Turns a capture into a JPEG of the given quality (0 to 100) and scale (1 is full size). */
export type Encode = (frame: Frame, quality: number, scale: number) => Frame

/**
 * What an agent gets. `image` is base64 JPEG, the field `splitImage` takes off. `width` and `height`
 * are the picture. `deviceWidth` and `deviceHeight` are the pixels a tap or swipe uses.
 */
export type AgentShot = { image: string; width: number; height: number; deviceWidth: number; deviceHeight: number }

/** A JPEG of the screen, shrunk by the same steps as a browser screenshot until it fits one socket line. */
export async function takeShot(device: Device, encode: Encode): Promise<AgentShot> {
  const raw = await device.frame()
  for (const { quality, scale } of SHOT_STEPS) {
    const shot = encode(raw, quality, scale)
    const image = shot.data.toString('base64')
    if (image.length <= MAX_IMAGE_BASE64) {
      return { image, width: shot.width, height: shot.height, deviceWidth: raw.width, deviceHeight: raw.height }
    }
  }
  throw new DeviceError('The screenshot is too large to send.')
}
