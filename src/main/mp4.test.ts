import { describe, expect, it } from 'vitest'
import { mp4 } from './mp4'

const format = { width: 720, height: 520, avcC: new Uint8Array([1, 0x64, 0, 0x33]) }
const sample = (atMs: number, key: boolean, ...data: number[]) => ({ data: new Uint8Array(data), atMs, key })
// The first frame comes 130 ms in, and one capture slot is missed before the third.
const samples = [sample(130, true, 1, 1, 1), sample(250, false, 2, 2), sample(500, true, 3, 3, 3, 3)]
const file = mp4(format, samples, 700)

/** The body of the box at the end of a path, such as `moov.trak`. */
function find(path: string): Buffer {
  let body = file
  for (const type of path.split('.')) {
    let at = 0
    while (at < body.length && body.toString('latin1', at + 4, at + 8) !== type) at += body.readUInt32BE(at)
    if (at >= body.length) throw new Error(`no ${type} box`)
    body = body.subarray(at + 8, at + body.readUInt32BE(at))
  }
  return body
}
const numbers = (body: Buffer) => Array.from({ length: body.length / 4 }, (_, i) => body.readUInt32BE(i * 4))
const table = (name: string) => numbers(find(`moov.trak.mdia.minf.stbl.${name}`).subarray(4))

describe('mp4', () => {
  it('lasts as long as the recording', () => {
    expect([find('moov.mvhd').readUInt32BE(12), find('moov.mvhd').readUInt32BE(16)]).toEqual([1000, 700])
    expect(find('moov.trak.mdia.mdhd').readUInt32BE(16)).toBe(700)
  })

  it('shows each frame until the next, the first from 0 and the last to the end', () => {
    // Runs of [count, duration]: 250, 250 and 200 ms.
    expect(table('stts')).toEqual([2, 2, 250, 1, 200])
  })

  it('points at the video data, with the size of each frame and the key frames', () => {
    const [, offset] = table('stco')
    expect(file.subarray(offset)).toEqual(Buffer.from([1, 1, 1, 2, 2, 3, 3, 3, 3]))
    expect(table('stsz')).toEqual([0, 3, 3, 2, 4])
    expect(table('stss')).toEqual([2, 1, 3])
    expect(table('stsc')).toEqual([1, 1, 3, 1])
  })

  it('puts the index before the video data', () => {
    expect(file.indexOf('moov')).toBeLessThan(file.indexOf('mdat'))
  })
})
