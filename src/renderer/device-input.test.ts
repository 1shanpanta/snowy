import { describe, expect, it } from 'vitest'
import { toGesture, type Box, type Press } from './device-input'

/** A 1080 x 2400 device shown in a 270 x 600 box at (100, 50), a quarter of the real size. */
const box: Box = { left: 100, top: 50, width: 270, height: 600 }
const screen = { deviceWidth: 1080, deviceHeight: 2400 }
const press = (x: number, y: number, at = 0): Press => ({ x, y, at })

describe('toGesture', () => {
  it('maps a click to device pixels by its share of the picture', () => {
    expect(toGesture(press(235, 350), press(235, 350, 80), box, screen)).toEqual({ kind: 'tap', x: 540, y: 1200 })
  })

  it('treats a small move as a tap at the press point', () => {
    expect(toGesture(press(100, 50), press(104, 53), box, screen)).toEqual({ kind: 'tap', x: 0, y: 0 })
  })

  it('turns a drag into a swipe with the time it took', () => {
    const swipe = toGesture(press(235, 550, 1000), press(235, 150, 1300), box, screen)
    expect(swipe).toEqual({ kind: 'swipe', x1: 540, y1: 2000, x2: 540, y2: 400, ms: 300 })
  })

  it('keeps the swipe time in a range an app can follow', () => {
    const quick = toGesture(press(150, 100, 0), press(300, 100, 10), box, screen)
    const slow = toGesture(press(150, 100, 0), press(300, 100, 9000), box, screen)
    expect([quick, slow].map((g) => (g?.kind === 'swipe' ? g.ms : 0))).toEqual([100, 1500])
  })

  it('stays on the screen when the release is outside the picture', () => {
    const swipe = toGesture(press(235, 350), press(900, -40, 200), box, screen)
    expect(swipe).toMatchObject({ x2: 1079, y2: 0 })
  })

  it('gives nothing for a picture that has no size yet', () => {
    expect(toGesture(press(0, 0), press(0, 0), { left: 0, top: 0, width: 0, height: 0 }, screen)).toBeNull()
  })
})
