import { describe, expect, it } from 'vitest'
import { RECORD_MAX_BYTES, RECORD_MAX_MS } from '../shared/recording'
import { delayToNextFrame, hostLabel, limitReached, recordingName, recordingsDir, scaledSize } from './recording-plan'

describe('recordingsDir', () => {
  it('is a Recordings folder inside the downloads folder', () => {
    expect(recordingsDir('/d')).toBe('/d/Recordings')
  })
})

describe('delayToNextFrame', () => {
  it('waits a whole period right after a slot', () => {
    expect(delayToNextFrame(1000, 1000)).toBe(125)
    expect(delayToNextFrame(1000, 1125)).toBe(125)
  })

  it('waits only the rest of the period inside a slot', () => {
    expect(delayToNextFrame(1000, 1030)).toBe(95)
  })

  it('keeps the grid after a late frame, so the next slot does not shift', () => {
    // 130 ms in: the slot at 125 is missed, the next one is at 250.
    expect(delayToNextFrame(1000, 1130)).toBe(120)
  })
})

describe('scaledSize', () => {
  it('shrinks a wide frame to the maximum width and keeps its shape', () => {
    expect(scaledSize(1440, 1040, 720)).toEqual({ width: 720, height: 520 })
  })

  it('never enlarges a small frame', () => {
    expect(scaledSize(400, 300, 720)).toEqual({ width: 400, height: 300 })
  })

  it('gives even sides, which the encoder needs', () => {
    const { width, height } = scaledSize(1001, 677, 720)
    expect(width % 2).toBe(0)
    expect(height % 2).toBe(0)
    expect(width).toBeLessThanOrEqual(722)
  })
})

describe('limitReached', () => {
  it('goes on below both limits', () => {
    expect(limitReached(RECORD_MAX_MS - 1, RECORD_MAX_BYTES - 1)).toBeNull()
  })

  it('stops at the time limit', () => {
    expect(limitReached(RECORD_MAX_MS, 0)).toBe('time')
  })

  it('stops at the size limit', () => {
    expect(limitReached(1000, RECORD_MAX_BYTES)).toBe('size')
  })
})

describe('hostLabel', () => {
  it('uses the host without www and without a port', () => {
    expect(hostLabel('https://www.example.com/a?b=1')).toBe('example.com')
    expect(hostLabel('http://localhost:3000/')).toBe('localhost')
  })

  it('falls back to tab for a page with no host', () => {
    expect(hostLabel('file:///tmp/a.html')).toBe('tab')
    expect(hostLabel('about:blank')).toBe('tab')
    expect(hostLabel('not a url')).toBe('tab')
  })
})

describe('recordingName', () => {
  it('uses the host and the local date and time', () => {
    expect(recordingName('example.com', new Date(2026, 11, 21, 9, 5, 7))).toBe('example.com-20261221-090507.webm')
  })
})
