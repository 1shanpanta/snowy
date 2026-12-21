const EBML_HEADER = 0x1a45dfa3
const SEGMENT = 0x18538067
const INFO = 0x1549a966
const TIMECODE_SCALE = 0x2ad7b1
const DURATION = 0x4489
const DEFAULT_SCALE_NS = 1_000_000

type Vint = { value: number; length: number; unknown: boolean }

/** Reads an EBML variable-length number. An id keeps its length marker bits. A size drops them. */
function readVint(buf: Buffer, pos: number, id: boolean): Vint | null {
  const first = buf[pos]
  if (first === undefined || first === 0) return null
  const length = Math.clz32(first) - 23
  if (length > 8 || pos + length > buf.length) return null
  const mask = id ? 0xff : 0xff >> length
  let value = first & mask
  let ones = (first & (0xff >> length)) === 0xff >> length
  for (let i = 1; i < length; i++) {
    const byte = buf[pos + i] ?? 0
    value = value * 256 + byte
    if (byte !== 0xff) ones = false
  }
  return { value, length, unknown: !id && ones }
}

/** A size as an EBML number of at least `minLength` bytes. */
function writeSize(value: number, minLength: number): Buffer {
  let length = minLength
  while (value >= 2 ** (7 * length) - 1) length++
  const out = Buffer.alloc(length)
  let rest = value
  for (let i = length - 1; i >= 0; i--) {
    out[i] = rest % 256
    rest = Math.floor(rest / 256)
  }
  out[0] = (out[0] ?? 0) | (0x80 >> (length - 1))
  return out
}

/**
 * MediaRecorder writes a live WebM with no duration, so a player shows no length and no time bar.
 * This adds a Duration to the Info element. The Segment keeps its unknown size, so nothing else
 * moves. A file in a layout this does not know, or one that has a duration already, comes back
 * unchanged. It is still a valid video.
 */
export function withDuration(webm: Buffer, durationMs: number): Buffer {
  const header = readVint(webm, 0, true)
  const headerSize = header && readVint(webm, header.length, false)
  if (!header || header.value !== EBML_HEADER || !headerSize) return webm
  const segmentAt = header.length + headerSize.length + headerSize.value
  const segment = readVint(webm, segmentAt, true)
  const segmentSize = segment && readVint(webm, segmentAt + segment.length, false)
  if (!segment || segment.value !== SEGMENT || !segmentSize?.unknown) return webm

  // The children before the first cluster have known sizes. Walk them to find Info.
  let pos = segmentAt + segment.length + segmentSize.length
  while (pos < webm.length) {
    const id = readVint(webm, pos, true)
    const size = id && readVint(webm, pos + id.length, false)
    if (!id || !size || size.unknown) return webm
    const start = pos + id.length + size.length
    const end = start + size.value
    if (end > webm.length) return webm
    if (id.value === INFO) return rewriteInfo(webm, { pos, sizeAt: pos + id.length, sizeLength: size.length, start, end }, durationMs)
    pos = end
  }
  return webm
}

type InfoAt = { pos: number; sizeAt: number; sizeLength: number; start: number; end: number }

function rewriteInfo(webm: Buffer, info: InfoAt, durationMs: number): Buffer {
  let scale = DEFAULT_SCALE_NS
  for (let pos = info.start; pos < info.end; ) {
    const id = readVint(webm, pos, true)
    const size = id && readVint(webm, pos + id.length, false)
    if (!id || !size) return webm
    const start = pos + id.length + size.length
    if (id.value === DURATION) return webm
    if (id.value === TIMECODE_SCALE) {
      if (size.value < 1 || size.value > 6) return webm
      scale = webm.readUIntBE(start, size.value)
    }
    pos = start + size.value
  }
  // The duration counts in timecode units, one millisecond with the default scale.
  const duration = Buffer.alloc(11)
  duration.writeUInt16BE(DURATION, 0)
  duration[2] = 0x88
  duration.writeDoubleBE((durationMs * 1_000_000) / scale, 3)
  const body = Buffer.concat([webm.subarray(info.start, info.end), duration])
  return Buffer.concat([
    webm.subarray(0, info.sizeAt),
    writeSize(body.length, info.sizeLength),
    body,
    webm.subarray(info.end)
  ])
}
