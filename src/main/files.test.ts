import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isInside, listDir, searchFiles } from './files'

let root: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'snowy-files-')))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const touch = (...parts: string[]) => {
  const path = join(root, ...parts)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, 'x')
}

describe('listDir', () => {
  it('puts folders first, sorts numbers naturally and hides dotfiles', async () => {
    touch('b.txt')
    touch('file10.txt')
    touch('file2.txt')
    touch('.secret')
    touch('zdir', 'inner.txt')
    const names = (await listDir(root)).map((entry) => entry.name)
    expect(names).toEqual(['zdir', 'b.txt', 'file2.txt', 'file10.txt'])
  })
})

describe('searchFiles', () => {
  it('finds a match in a nested folder, ignoring case', async () => {
    touch('a', 'b', 'Quarterly-Report.pdf')
    touch('a', 'notes.txt')
    const hits = await searchFiles(root, 'report')
    expect(hits.map((hit) => hit.name)).toEqual(['Quarterly-Report.pdf'])
  })

  it('does not look inside node_modules or dot folders', async () => {
    touch('node_modules', 'pkg', 'target.js')
    touch('.git', 'target.txt')
    touch('src', 'target.ts')
    const hits = await searchFiles(root, 'target')
    expect(hits.map((hit) => hit.name)).toEqual(['target.ts'])
  })

  it('returns nothing for a blank query and stops at the time budget', async () => {
    touch('a.txt')
    expect(await searchFiles(root, '   ')).toEqual([])
    let t = 0
    const slowClock = () => (t += 2000)
    touch('deep', 'a.txt')
    const hits = await searchFiles(root, 'a', slowClock)
    expect(hits.length).toBeLessThanOrEqual(1)
  })
})

describe('isInside', () => {
  it('allows a file inside the root and refuses a path outside it', async () => {
    touch('ok.txt')
    expect(await isInside([root], join(root, 'ok.txt'))).toBe(true)
    expect(await isInside([root], join(root, '..'))).toBe(false)
  })

  it('refuses a symlink that points outside the root', async () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'snowy-outside-')))
    try {
      writeFileSync(join(outside, 'secret.txt'), 's')
      symlinkSync(outside, join(root, 'link'))
      expect(await isInside([root], join(root, 'link', 'secret.txt'))).toBe(false)
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('refuses a path that does not exist', async () => {
    expect(await isInside([root], join(root, 'missing.txt'))).toBe(false)
  })
})
