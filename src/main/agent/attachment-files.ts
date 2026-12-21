import { open, realpath, stat } from 'node:fs/promises'
import { withinRoots } from '../files'
import { MAX_ATTACHMENT_BYTES, type Attachment } from './attachments'

export const MAX_TEXT_BYTES = 200 * 1024

/** A reason the user or the agent can read. */
export class AttachError extends Error {}

const SIZE_CAP_MB = MAX_ATTACHMENT_BYTES / 1024 / 1024

/** The real path and size of a file the user may attach: a regular file in a files root, under the size cap. */
export async function resolveAttachable(roots: string[], path: string): Promise<{ path: string; size: number }> {
  let real: string
  try {
    real = await realpath(path)
  } catch {
    throw new AttachError('The file is gone.')
  }
  if (!withinRoots(roots, real)) throw new AttachError('The file is outside the folders in the files panel.')
  const info = await stat(real)
  if (!info.isFile()) throw new AttachError('Only a file can be attached.')
  if (info.size > MAX_ATTACHMENT_BYTES) throw new AttachError(`The file is over ${SIZE_CAP_MB} MB.`)
  return { path: real, size: info.size }
}

/**
 * Checks an attached file again before the agent touches it. A path that now resolves somewhere
 * else (a symlink put in its place) or is no longer a regular file is refused.
 */
export async function verifyAttached(file: Attachment): Promise<void> {
  const changed = new AttachError('The attached file moved or changed. Ask the user to attach it again.')
  let real: string
  try {
    real = await realpath(file.path)
  } catch {
    throw changed
  }
  if (real !== file.path) throw changed
  const info = await stat(real)
  if (!info.isFile()) throw changed
  if (info.size > MAX_ATTACHMENT_BYTES) throw new AttachError(`The file is now over ${SIZE_CAP_MB} MB.`)
}

/** The text of an attached file. Only UTF-8 text up to 200 KB. The read never goes past that size. */
export async function readAttachmentText(file: Attachment): Promise<string> {
  await verifyAttached(file)
  const handle = await open(file.path, 'r')
  let bytes: Buffer
  try {
    const buffer = Buffer.alloc(MAX_TEXT_BYTES + 1)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    bytes = buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
  if (bytes.length > MAX_TEXT_BYTES) {
    throw new AttachError(`The file is too large to read. read_attachment reads text up to ${MAX_TEXT_BYTES / 1024} KB.`)
  }
  const notText = new AttachError('The file is not UTF-8 text, so it cannot be read.')
  if (bytes.includes(0)) throw notText
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw notText
  }
}
