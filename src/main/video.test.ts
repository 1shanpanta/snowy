import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nameOfUrl, viewerSources } from '../shared/video'
import { resolveVideo, viewerUrl } from './video'

let root: string
let outside: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'snowy-video-')))
  outside = realpathSync(mkdtempSync(join(tmpdir(), 'snowy-vout-')))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

const put = (dir: string, name: string) => {
  const path = join(dir, name)
  writeFileSync(path, 'x')
  return path
}

describe('resolveVideo', () => {
  it('returns the real path of a video inside a root', async () => {
    const clip = put(root, 'clip.MP4')
    expect(await resolveVideo([root], clip)).toBe(clip)
  })

  it('refuses a file that is not a video, a folder named like one, and a missing file', async () => {
    expect(await resolveVideo([root], put(root, 'notes.txt'))).toBeNull()
    mkdirSync(join(root, 'folder.mp4'))
    expect(await resolveVideo([root], join(root, 'folder.mp4'))).toBeNull()
    expect(await resolveVideo([root], join(root, 'none.mp4'))).toBeNull()
  })

  it('refuses a video outside every root, also through a symlink in a root', async () => {
    const far = put(outside, 'far.mp4')
    expect(await resolveVideo([root], far)).toBeNull()
    symlinkSync(far, join(root, 'link.mp4'))
    expect(await resolveVideo([root], join(root, 'link.mp4'))).toBeNull()
  })

  it('refuses a symlink named like a video that points at a non-video', async () => {
    const secret = put(root, 'secret.txt')
    symlinkSync(secret, join(root, 'disguise.mp4'))
    expect(await resolveVideo([root], join(root, 'disguise.mp4'))).toBeNull()
  })
})

describe('viewerUrl', () => {
  const page = 'file:///app/out/renderer/video.html'

  it('carries one video that the viewer reads back, spaces and all', () => {
    const url = viewerUrl(page, '/Users/x/My Clips/a b.mp4')
    expect(url.startsWith(`${page}?`)).toBe(true)
    const sources = viewerSources(new URL(url).search)
    expect(sources).toEqual({ a: 'file:///Users/x/My%20Clips/a%20b.mp4', b: null })
    expect(nameOfUrl(sources!.a)).toBe('a b.mp4')
  })

  it('carries two videos in order', () => {
    const sources = viewerSources(new URL(viewerUrl(page, '/x/first.mp4', '/x/second.webm')).search)
    expect(sources && [nameOfUrl(sources.a), nameOfUrl(sources.b!)]).toEqual(['first.mp4', 'second.webm'])
  })

  it('keeps a hash or question mark in a file name out of the address structure', () => {
    const sources = viewerSources(new URL(viewerUrl(page, '/x/a#1?.mp4')).search)
    expect(sources && nameOfUrl(sources.a)).toBe('a#1?.mp4')
  })
})
