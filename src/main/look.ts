import { nativeImage } from 'electron'
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { paletteFrom, parseLook, type Look } from '../shared/look'
import { writeFileAtomic } from './persist'

/** The longest side of the copy of the user's picture. It is sharp on a 16 inch Retina screen. */
const MAX_SIDE = 3200

const run = promisify(execFile)
const sips = (...args: string[]) => run('/usr/bin/sips', args, { timeout: 30_000 })

/** macOS makes the copy, so each kind of picture it can read works, HEIC too. A thumbnail can be a file icon. */
async function toJpeg(from: string, to: string): Promise<void> {
  const { stdout } = await sips('-g', 'pixelWidth', '-g', 'pixelHeight', from).catch(() => ({ stdout: '' }))
  const sides = [...stdout.matchAll(/pixel(?:Width|Height): (\d+)/g)].map((match) => Number(match[1]))
  if (sides.length !== 2) throw new Error('not a picture')
  // With -Z, sips also makes a small picture larger.
  const fit = Math.max(...sides) > MAX_SIDE ? ['-Z', String(MAX_SIDE)] : []
  await sips('-s', 'format', 'jpeg', '-s', 'formatOptions', '88', ...fit, from, '--out', to).catch(() => {
    throw new Error('not a picture')
  })
}

/** The wallpaper and the colors. The user's picture is copied, so it stays when the original moves. */
export class LookStore {
  private look: Look
  private readonly file: string
  private readonly picture: string

  constructor(dir: string) {
    this.file = join(dir, 'look.json')
    this.picture = join(dir, 'wallpaper.jpg')
    this.look = parseLook(this.read())
  }

  private read(): unknown {
    try {
      return JSON.parse(readFileSync(this.file, 'utf8'))
    } catch {
      return null
    }
  }

  get = (): Look => this.look

  /** Takes a wallpaper and colors. The user's picture never comes from the window. */
  set(value: { wallpaper: unknown; colors: unknown }): void {
    this.save(parseLook({ ...value, own: this.look.own }))
  }

  /** Copies a picture and takes its colors. It throws when the file is not a picture. */
  async usePicture(path: string): Promise<void> {
    const copy = `${this.picture}.new`
    try {
      await toJpeg(path, copy)
      const bytes = await readFile(copy)
      const small = nativeImage.createFromBuffer(bytes).resize({ width: 96, height: 96, quality: 'good' })
      const palette = paletteFrom(small.toBitmap())
      writeFileAtomic(this.picture, bytes)
      this.save({ wallpaper: 'own', colors: 'auto', own: { id: Date.now(), palette } })
    } finally {
      await rm(copy, { force: true })
    }
  }

  pictureBytes = (): Promise<Uint8Array | null> => readFile(this.picture).catch(() => null)

  private save(next: Look): void {
    writeFileAtomic(this.file, JSON.stringify(next))
    this.look = next
  }
}
