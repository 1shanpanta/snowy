import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isInside, listDir, realInsideSync, searchFiles } from './files'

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

  it('keeps folders when a folder has more than 500 files', async () => {
    for (let i = 0; i < 600; i++) touch(`f${String(i).padStart(3, '0')}.txt`)
    touch('zfolder', 'a.txt')
    const entries = await listDir(root)
    expect(entries).toHaveLength(500)
    expect(entries[0]?.name).toBe('zfolder')
  })
})

describe('searchFiles', () => {
  it('finds a match in a nested folder, ignoring case', async () => {
    touch('a', 'b', 'Quarterly-Report.pdf')
    touch('a', 'notes.txt')
    const hits = await searchFiles(root, 'report')
    expect(hits.map((hit) => hit.name)).toEqual(['Quarterly-Report.pdf'])
  })

  it('finds a name stored decomposed from composed keyboard text, and the other way round', async () => {
    touch('レポート.pdf'.normalize('NFD'))
    touch('ガイド.txt'.normalize('NFC'))
    expect(await searchFiles(root, 'レポート'.normalize('NFC'))).toHaveLength(1)
    expect(await searchFiles(root, 'ガイド'.normalize('NFD'))).toHaveLength(1)
  })

  it('returns at most 200 results when a deeper folder is still to be read', async () => {
    for (let i = 0; i < 1000; i++) touch(`hit${i}.txt`)
    touch('sub', 'other.txt')
    expect(await searchFiles(root, 'hit', () => 0)).toHaveLength(200)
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

describe('realInsideSync', () => {
  it('returns the real path of a file inside the root, through a symlink that stays inside', () => {
    touch('real.txt')
    symlinkSync(join(root, 'real.txt'), join(root, 'alias.txt'))
    expect(realInsideSync([root], join(root, 'alias.txt'))).toBe(join(root, 'real.txt'))
  })

  it('returns null for a path outside, a symlink out of the root and a missing file', () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'snowy-outside-')))
    try {
      writeFileSync(join(outside, 'secret.txt'), 's')
      symlinkSync(join(outside, 'secret.txt'), join(root, 'link.txt'))
      expect(realInsideSync([root], join(outside, 'secret.txt'))).toBeNull()
      expect(realInsideSync([root], join(root, 'link.txt'))).toBeNull()
      expect(realInsideSync([root], join(root, 'missing.txt'))).toBeNull()
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('does not treat a sibling folder with the same prefix as inside', () => {
    const sibling = `${root}-extra`
    mkdirSync(sibling)
    try {
      writeFileSync(join(sibling, 'a.txt'), 'x')
      expect(realInsideSync([root], join(sibling, 'a.txt'))).toBeNull()
    } finally {
      rmSync(sibling, { recursive: true, force: true })
    }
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

  it('allows everything below the root folder "/"', async () => {
    expect(await isInside(['/'], root)).toBe(true)
  })

  it('refuses a path that does not exist', async () => {
    expect(await isInside([root], join(root, 'missing.txt'))).toBe(false)
  })
})
