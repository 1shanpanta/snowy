import { realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isVideoPath } from '../shared/video'
import { withinRoots } from './files'

/** The real path of a video file inside a files root, or null for anything else. */
export async function resolveVideo(roots: string[], path: string): Promise<string | null> {
  let real: string
  try {
    real = await realpath(path)
  } catch {
    return null
  }
  if (!withinRoots(roots, real) || !isVideoPath(real)) return null
  return (await stat(real)).isFile() ? real : null
}

/** The viewer address for one video, or two to compare. Only main builds it, so the page never makes a file URL. */
export function viewerUrl(page: string, a: string, b?: string): string {
  const url = new URL(page)
  url.searchParams.set('a', pathToFileURL(a).href)
  if (b) url.searchParams.set('b', pathToFileURL(b).href)
  return url.href
}

/** Where the viewer page is: the dev server while developing, else the built file. */
export function viewerPage(): string {
  const dev = process.env['ELECTRON_RENDERER_URL']
  return dev ? `${dev}/video.html` : pathToFileURL(join(__dirname, '../renderer/video.html')).href
}
