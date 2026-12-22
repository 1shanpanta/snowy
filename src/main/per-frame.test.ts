import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FRAME_MS, perFrame } from './per-frame'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('runs the first call at once and joins the calls of one frame, with the newest state', () => {
  let state = 0
  const seen: number[] = []
  const call = perFrame(() => seen.push(state))
  for (state = 1; state <= 5; state++) call()
  state = 5
  expect(seen).toEqual([1])
  vi.advanceTimersByTime(FRAME_MS)
  expect(seen).toEqual([1, 5])
  // Nothing new came, so nothing more runs.
  vi.advanceTimersByTime(FRAME_MS * 10)
  expect(seen).toEqual([1, 5])
})

it('goes on after a run that throws', () => {
  const work = vi.fn().mockImplementationOnce(() => {
    throw new Error('window gone')
  })
  const call = perFrame(work)
  expect(call).toThrow('window gone')
  vi.advanceTimersByTime(FRAME_MS)
  call()
  expect(work).toHaveBeenCalledTimes(2)
})
