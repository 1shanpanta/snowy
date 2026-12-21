export type Press = { x: number; y: number; at: number }
export type Box = { left: number; top: number; width: number; height: number }
export type Screen = { deviceWidth: number; deviceHeight: number }

export type Gesture =
  | { kind: 'tap'; x: number; y: number }
  | { kind: 'swipe'; x1: number; y1: number; x2: number; y2: number; ms: number }

/** A press that moves less than this many window pixels is a tap. */
const TAP_SLOP = 8
const MIN_SWIPE_MS = 100
const MAX_SWIPE_MS = 1_500

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high)

/**
 * Turns a press and a release on the picture into a tap or a swipe in device pixels.
 * The picture may be shown at any size, so a window point maps by its share of the box.
 */
export function toGesture(down: Press, up: Press, box: Box, screen: Screen): Gesture | null {
  if (box.width <= 0 || box.height <= 0) return null
  const onDevice = (p: Press) => ({
    x: Math.round(clamp(((p.x - box.left) / box.width) * screen.deviceWidth, 0, screen.deviceWidth - 1)),
    y: Math.round(clamp(((p.y - box.top) / box.height) * screen.deviceHeight, 0, screen.deviceHeight - 1))
  })
  const from = onDevice(down)
  if (Math.hypot(up.x - down.x, up.y - down.y) < TAP_SLOP) return { kind: 'tap', ...from }
  const to = onDevice(up)
  return {
    kind: 'swipe',
    x1: from.x,
    y1: from.y,
    x2: to.x,
    y2: to.y,
    ms: clamp(up.at - down.at, MIN_SWIPE_MS, MAX_SWIPE_MS)
  }
}
