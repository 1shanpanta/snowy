import { describe, expect, it } from 'vitest'
import { withDuration } from './webm'

const el = (id: number[], payload: Buffer): Buffer =>
  Buffer.concat([Buffer.from(id), Buffer.from([0x80 | payload.length]), payload])

const UNKNOWN_SIZE = Buffer.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])
const header = el([0x1a, 0x45, 0xdf, 0xa3], Buffer.from('webm'))
const segmentStart = Buffer.concat([Buffer.from([0x18, 0x53, 0x80, 0x67]), UNKNOWN_SIZE])
const tracks = el([0x16, 0x54, 0xae, 0x6b], Buffer.from('tracks'))
const cluster = Buffer.concat([Buffer.from([0x1f, 0x43, 0xb6, 0x75]), UNKNOWN_SIZE, Buffer.from('frames')])

const scaleOf = (ns: number) => el([0x2a, 0xd7, 0xb1], Buffer.from([(ns >> 16) & 255, (ns >> 8) & 255, ns & 255]))
const infoWith = (...children: Buffer[]) => el([0x15, 0x49, 0xa9, 0x66], Buffer.concat(children))
const writingApp = (text: string) => el([0x57, 0x41], Buffer.from(text))

/** A file shaped like MediaRecorder output: header, unknown-size Segment, Info, Tracks, Cluster. */
const file = (info: Buffer) => Buffer.concat([header, segmentStart, info, tracks, cluster])

const infoAt = header.length + segmentStart.length

describe('withDuration', () => {
  it('adds a duration and leaves everything after Info untouched', () => {
    const info = infoWith(scaleOf(1_000_000), writingApp('Chrome'))
    const input = file(info)
    const out = withDuration(input, 10_123)

    // Info grew by one 11 byte Duration element, and its size field says so.
    expect(out.length).toBe(input.length + 11)
    expect(out[infoAt + 4]).toBe(0x80 | (info.length - 5 + 11))
    const durationAt = infoAt + info.length
    expect(out.subarray(durationAt, durationAt + 3)).toEqual(Buffer.from([0x44, 0x89, 0x88]))
    expect(out.readDoubleBE(durationAt + 3)).toBe(10_123)
    // Tracks and the cluster follow Info, byte for byte.
    expect(out.subarray(out.length - tracks.length - cluster.length)).toEqual(Buffer.concat([tracks, cluster]))
    expect(out.subarray(0, infoAt)).toEqual(input.subarray(0, infoAt))
  })

  it('counts the duration in the file timecode scale', () => {
    const input = file(infoWith(scaleOf(2_000_000), writingApp('Chrome')))
    const out = withDuration(input, 10_000)
    const durationAt = out.indexOf(Buffer.from([0x44, 0x89, 0x88]))
    expect(out.readDoubleBE(durationAt + 3)).toBe(5_000)
  })

  it('widens the size field when Info no longer fits one byte', () => {
    const info = infoWith(scaleOf(1_000_000), writingApp('x'.repeat(115)))
    expect(info.length - 5).toBe(125)
    const input = file(info)
    const out = withDuration(input, 5_000)
    // The Info body is 125 bytes, so 136 with the Duration. 136 needs a two byte size: 0x40 0x88.
    expect(out.subarray(infoAt + 4, infoAt + 6)).toEqual(Buffer.from([0x40, 0x88]))
    expect(out.subarray(out.length - tracks.length - cluster.length)).toEqual(Buffer.concat([tracks, cluster]))
  })

  it('returns a file that already has a duration unchanged', () => {
    const withIt = file(infoWith(scaleOf(1_000_000), Buffer.from([0x44, 0x89, 0x88, 0, 0, 0, 0, 0, 0, 0, 0])))
    expect(withDuration(withIt, 9_000)).toEqual(withIt)
  })

  it('returns bytes that are not a WebM unchanged', () => {
    const junk = Buffer.from('this is not a video file')
    expect(withDuration(junk, 1_000)).toEqual(junk)
    expect(withDuration(Buffer.alloc(0), 1_000)).toEqual(Buffer.alloc(0))
  })

  it('returns a file with a Segment of known size unchanged', () => {
    const known = Buffer.concat([header, Buffer.from([0x18, 0x53, 0x80, 0x67, 0x84, 1, 2, 3, 4])])
    expect(withDuration(known, 1_000)).toEqual(known)
  })
})
