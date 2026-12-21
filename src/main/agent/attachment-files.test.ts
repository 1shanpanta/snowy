import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AttachError, MAX_TEXT_BYTES, readAttachmentText, resolveAttachable, verifyAttached } from './attachment-files'
import { MAX_ATTACHMENT_BYTES } from './attachments'

let root: string
let outside: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'snowy-att-')))
  outside = realpathSync(mkdtempSync(join(tmpdir(), 'snowy-out-')))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

const put = (path: string, content: string | Buffer) => {
  writeFileSync(path, content)
  return path
}
const attached = (path: string, size = 1) => ({ name: 'f', path, size })

describe('resolveAttachable', () => {
  it('returns the real path and size of a file inside a root', async () => {
    const file = put(join(root, 'a.txt'), 'hello')
    expect(await resolveAttachable([root], file)).toEqual({ path: file, size: 5 })
  })

  it('refuses a file outside every root', async () => {
    const file = put(join(outside, 'a.txt'), 'x')
    await expect(resolveAttachable([root], file)).rejects.toThrow(/outside/)
  })

  it('refuses a symlink in a root that points outside it', async () => {
    const target = put(join(outside, 'secret.txt'), 's')
    symlinkSync(target, join(root, 'link.txt'))
    await expect(resolveAttachable([root], join(root, 'link.txt'))).rejects.toThrow(/outside/)
  })

  it('resolves a symlink that stays inside the root to its real path', async () => {
    const file = put(join(root, 'real.txt'), 'x')
    symlinkSync(file, join(root, 'alias.txt'))
    expect((await resolveAttachable([root], join(root, 'alias.txt'))).path).toBe(file)
  })

  it('refuses a folder, a missing file and a file over the cap', async () => {
    mkdirSync(join(root, 'dir'))
    await expect(resolveAttachable([root], join(root, 'dir'))).rejects.toThrow(/only a file/i)
    await expect(resolveAttachable([root], join(root, 'none.txt'))).rejects.toThrow(/gone/)
    const big = join(root, 'big.bin')
    put(big, '')
    truncateSync(big, MAX_ATTACHMENT_BYTES + 1)
    await expect(resolveAttachable([root], big)).rejects.toThrow(/over 25 MB/)
  })
})

describe('verifyAttached', () => {
  it('passes for the file as attached', async () => {
    await expect(verifyAttached(attached(put(join(root, 'a.txt'), 'x')))).resolves.toBeUndefined()
  })

  it('refuses a file replaced by a symlink after it was attached', async () => {
    const file = join(root, 'a.txt')
    put(file, 'x')
    const secret = put(join(outside, 'secret.txt'), 's')
    const entry = attached(file)
    rmSync(file)
    symlinkSync(secret, file)
    await expect(verifyAttached(entry)).rejects.toBeInstanceOf(AttachError)
  })

  it('refuses a file that is gone', async () => {
    await expect(verifyAttached(attached(join(root, 'gone.txt')))).rejects.toThrow(/moved or changed/)
  })
})

describe('readAttachmentText', () => {
  it('reads UTF-8 text', async () => {
    const file = put(join(root, 'a.txt'), 'caf\u00e9 \u3053\u3093\u306b\u3061\u306f')
    expect(await readAttachmentText(attached(file))).toBe('caf\u00e9 \u3053\u3093\u306b\u3061\u306f')
  })

  it('reads a file of exactly the limit and refuses one byte more', async () => {
    const edge = put(join(root, 'edge.txt'), 'a'.repeat(MAX_TEXT_BYTES))
    expect(await readAttachmentText(attached(edge))).toHaveLength(MAX_TEXT_BYTES)
    const over = put(join(root, 'over.txt'), 'a'.repeat(MAX_TEXT_BYTES + 1))
    await expect(readAttachmentText(attached(over))).rejects.toThrow(/too large/)
  })

  it('refuses binary data, both with a zero byte and with invalid UTF-8', async () => {
    const zero = put(join(root, 'zero.bin'), Buffer.from([0x68, 0x00, 0x69]))
    await expect(readAttachmentText(attached(zero))).rejects.toThrow(/not UTF-8 text/)
    const bad = put(join(root, 'bad.bin'), Buffer.from([0xff, 0xfe, 0xfd]))
    await expect(readAttachmentText(attached(bad))).rejects.toThrow(/not UTF-8 text/)
  })

  it('does not read through a symlink that replaced the file', async () => {
    const file = join(root, 'a.txt')
    put(file, 'x')
    const secret = put(join(outside, 'secret.txt'), 'top secret')
    const entry = attached(file)
    rmSync(file)
    symlinkSync(secret, file)
    await expect(readAttachmentText(entry)).rejects.toBeInstanceOf(AttachError)
  })
})
