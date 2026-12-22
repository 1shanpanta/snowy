// A plain MP4 with one H.264 track (ISO 14496-12). MediaRecorder also writes MP4, but in fragments
// whose sample durations AVFoundation reads wrong, so QuickTime and Finder show a wrong length.
import type { VideoFormat, VideoSample } from '../shared/recording'

/** Every time in the file counts in milliseconds. */
const TIMESCALE = 1000

const u16 = (...values: number[]): Buffer => {
  const out = Buffer.alloc(values.length * 2)
  values.forEach((value, i) => out.writeUInt16BE(value, i * 2))
  return out
}
const u32 = (...values: number[]): Buffer => {
  const out = Buffer.alloc(values.length * 4)
  values.forEach((value, i) => out.writeUInt32BE(value, i * 4))
  return out
}
const zero = (bytes: number): Buffer => Buffer.alloc(bytes)

const box = (type: string, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts)
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body])
}
/** A box that starts with a version of 0 and its flags. */
const full = (type: string, flags: number, ...parts: Buffer[]): Buffer => box(type, u32(flags), ...parts)

const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)

/** How long each sample shows. The first shows from 0, and the last until the end of the recording. */
function sampleDurations(samples: VideoSample[], durationMs: number): number[] {
  const starts = samples.map((sample, i) => (i === 0 ? 0 : Math.round(sample.atMs)))
  return starts.map((start, i) => (starts[i + 1] ?? Math.max(start + 1, Math.round(durationMs))) - start)
}

/** `stts` holds runs of samples with the same duration. */
function timeTable(durations: number[]): Buffer {
  const runs: [count: number, duration: number][] = []
  for (const duration of durations) {
    const last = runs.at(-1)
    if (last && last[1] === duration) last[0] += 1
    else runs.push([1, duration])
  }
  return full('stts', 0, u32(runs.length, ...runs.flat()))
}

function sampleTable({ width, height, avcC }: VideoFormat, samples: VideoSample[], durations: number[], dataAt: number): Buffer {
  const entry = box(
    'avc1',
    zero(6),
    u16(1),
    zero(16),
    u16(width, height),
    u32(0x480000, 0x480000, 0),
    u16(1),
    zero(32),
    u16(24, 0xffff),
    box('avcC', Buffer.from(avcC))
  )
  const keys = samples.flatMap((sample, i) => (sample.key ? [i + 1] : []))
  return box(
    'stbl',
    full('stsd', 0, u32(1), entry),
    timeTable(durations),
    full('stss', 0, u32(keys.length, ...keys)),
    // All samples are in one chunk, right after the header.
    full('stsc', 0, u32(1, 1, samples.length, 1)),
    full('stsz', 0, u32(0, samples.length, ...samples.map((sample) => sample.data.byteLength))),
    full('stco', 0, u32(1, dataAt))
  )
}

function movie(format: VideoFormat, samples: VideoSample[], durations: number[], dataAt: number): Buffer {
  const duration = durations.reduce((sum, value) => sum + value, 0)
  const header = full('mvhd', 0, u32(0, 0, TIMESCALE, duration, 0x10000), u16(0x100), zero(10), MATRIX, zero(24), u32(2))
  const trackHeader = full('tkhd', 3, u32(0, 0, 1, 0, duration), zero(16), MATRIX, u32(format.width * 0x10000, format.height * 0x10000))
  const media = box(
    'mdia',
    // 0x55c4 is the language code `und`.
    full('mdhd', 0, u32(0, 0, TIMESCALE, duration), u16(0x55c4, 0)),
    full('hdlr', 0, u32(0), Buffer.from('vide'), zero(12), Buffer.from('video\0')),
    box(
      'minf',
      full('vmhd', 1, zero(8)),
      box('dinf', full('dref', 0, u32(1), full('url ', 1))),
      sampleTable(format, samples, durations, dataAt)
    )
  )
  return box('moov', header, box('trak', trackHeader, media))
}

/** The whole file. The index comes before the video data, so a player can start at once. */
export function mp4(format: VideoFormat, samples: VideoSample[], durationMs: number): Buffer {
  const fileType = box('ftyp', Buffer.from('isom'), u32(0x200), Buffer.from('isomiso2avc1mp41'))
  const durations = sampleDurations(samples, durationMs)
  // The size of the index does not depend on the offset in it, so a first pass gives that offset.
  const dataAt = fileType.length + movie(format, samples, durations, 0).length + 8
  return Buffer.concat([fileType, movie(format, samples, durations, dataAt), box('mdat', ...samples.map((s) => Buffer.from(s.data)))])
}
