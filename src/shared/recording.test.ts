import { describe, expect, it } from 'vitest'
import { fitInside, formatElapsed } from './recording'

describe('fitInside', () => {
  it('fills a target of the same shape', () => {
    expect(fitInside({ width: 400, height: 200 }, { width: 800, height: 400 })).toEqual({
      x: 0,
      y: 0,
      width: 800,
      height: 400
    })
  })

  it('centers a taller frame with bars at the sides', () => {
    expect(fitInside({ width: 100, height: 200 }, { width: 400, height: 200 })).toEqual({
      x: 150,
      y: 0,
      width: 100,
      height: 200
    })
  })

  it('centers a wider frame with bars above and below', () => {
    expect(fitInside({ width: 200, height: 100 }, { width: 200, height: 200 })).toEqual({
      x: 0,
      y: 50,
      width: 200,
      height: 100
    })
  })
})

describe('formatElapsed', () => {
  it('shows minutes and two-digit seconds', () => {
    expect(formatElapsed(0)).toBe('0:00')
    expect(formatElapsed(7)).toBe('0:07')
    expect(formatElapsed(65)).toBe('1:05')
    expect(formatElapsed(120)).toBe('2:00')
  })

  it('never shows a negative or part of a second', () => {
    expect(formatElapsed(-3)).toBe('0:00')
    expect(formatElapsed(9.9)).toBe('0:09')
  })
})
