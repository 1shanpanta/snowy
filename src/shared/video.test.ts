import { describe, expect, it } from 'vitest'
import { estimateFps, formatClock, isVideoPath, nameOfUrl, stepTime, viewerSources } from './video'

describe('isVideoPath', () => {
  it('accepts the four video types in any case', () => {
    for (const name of ['a.mp4', 'a.MOV', 'a.webm', 'a.m4v', '/x/y/clip.Mp4']) expect(isVideoPath(name)).toBe(true)
  })

  it('refuses other files, a bare extension and a dot in a folder name', () => {
    for (const name of ['a.txt', 'a.mp4.txt', 'mp4', '/x/.mp4', '/dir.mp4/file', 'a.avi']) {
      expect(isVideoPath(name)).toBe(false)
    }
  })
})

describe('viewerSources', () => {
  it('reads one video, and two', () => {
    expect(viewerSources('?a=file:///x/a.mp4')).toEqual({ a: 'file:///x/a.mp4', b: null })
    expect(viewerSources('?a=file%3A%2F%2F%2Fx%2Fa.mp4&b=file%3A%2F%2F%2Fy%2Fb.mov')).toEqual({
      a: 'file:///x/a.mp4',
      b: 'file:///y/b.mov'
    })
  })

  it('is null without a file address, or when either is not a file address', () => {
    expect(viewerSources('')).toBeNull()
    expect(viewerSources('?b=file:///x/b.mp4')).toBeNull()
    expect(viewerSources('?a=https://example.com/a.mp4')).toBeNull()
    expect(viewerSources('?a=file:///x/a.mp4&b=https://example.com/b.mp4')).toBeNull()
    expect(viewerSources('?a=not a url')).toBeNull()
  })
})

describe('nameOfUrl', () => {
  it('gives the decoded file name', () => {
    expect(nameOfUrl('file:///x/My%20clip%20%281%29.mp4')).toBe('My clip (1).mp4')
  })
})

describe('stepTime', () => {
  const fps = 30
  const duration = 10

  it('lands in the middle of the next frame', () => {
    expect(stepTime(0, 1, fps, duration)).toBeCloseTo(1.5 / 30)
  })

  it('moves one frame from a time inside a frame, and back again', () => {
    const forward = stepTime(1.0, 1, fps, duration)
    expect(Math.floor(forward * fps)).toBe(31)
    expect(Math.floor(stepTime(forward, -1, fps, duration) * fps)).toBe(30)
  })

  it('moves ten frames', () => {
    expect(Math.floor(stepTime(2, 10, fps, duration) * fps)).toBe(70)
  })

  it('does not go before the first frame or after the last one', () => {
    expect(Math.floor(stepTime(0, -1, fps, duration) * fps)).toBe(0)
    expect(Math.floor(stepTime(0.01, -10, fps, duration) * fps)).toBe(0)
    const end = stepTime(duration, 1, fps, duration)
    expect(end).toBeLessThanOrEqual(duration)
    expect(Math.floor(end * fps)).toBe(299)
  })

  it('uses the frame rate it is given', () => {
    expect(Math.floor(stepTime(1, 1, 24, duration) * 24)).toBe(25)
  })

  it('stays put when the length is not known yet', () => {
    expect(stepTime(3, 1, fps, NaN)).toBe(3)
  })
})

describe('estimateFps', () => {
  it('reads the rate from two neighbouring frames', () => {
    expect(estimateFps({ mediaTime: 1, presentedFrames: 10 }, { mediaTime: 1 + 1 / 24, presentedFrames: 11 })).toBeCloseTo(24)
  })

  it('is null when a frame was dropped, time did not advance, or the rate is not plausible', () => {
    expect(estimateFps({ mediaTime: 1, presentedFrames: 10 }, { mediaTime: 1.066, presentedFrames: 12 })).toBeNull()
    expect(estimateFps({ mediaTime: 1, presentedFrames: 10 }, { mediaTime: 1, presentedFrames: 11 })).toBeNull()
    expect(estimateFps({ mediaTime: 2, presentedFrames: 10 }, { mediaTime: 1, presentedFrames: 11 })).toBeNull()
    expect(estimateFps({ mediaTime: 1, presentedFrames: 10 }, { mediaTime: 2, presentedFrames: 11 })).toBeNull()
  })
})

describe('formatClock', () => {
  it('writes minutes, seconds and milliseconds', () => {
    expect(formatClock(0)).toBe('0:00.000')
    expect(formatClock(65.5)).toBe('1:05.500')
    expect(formatClock(-3)).toBe('0:00.000')
  })
})
