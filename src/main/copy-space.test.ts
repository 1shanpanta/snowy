import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Cookie, Session } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addCookies, copyFiles } from './copy-space'

// The real cpSync, which a test can follow with a change to the source.
vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>()
  return { ...actual, cpSync: vi.fn(actual.cpSync) }
})
const real = (await vi.importActual<typeof import('node:fs')>('node:fs')).cpSync

let dir: string
let from: string
let to: string
const put = (path: string, text = path) => {
  mkdirSync(dirname(join(from, path)), { recursive: true })
  writeFileSync(join(from, path), text)
}
const files = (root: string) => (readdirSync(root, { recursive: true }) as string[]).sort()

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'snowy-copy-'))
  from = join(dir, 'from')
  to = join(dir, 'to')
  mkdirSync(from)
  vi.mocked(cpSync).mockReset().mockImplementation(real)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('copyFiles', () => {
  it('copies cookies, local storage and IndexedDB, and nothing else', async () => {
    for (const path of ['Cookies', 'Cookies-journal', 'Local Storage/leveldb/1.log', 'IndexedDB/a.leveldb/1.log', 'IndexedDB/a.blob/1/00/2']) put(path)
    put('Cache/big')
    await copyFiles(from, to)
    expect(files(to)).toEqual(files(from).filter((path) => !path.startsWith('Cache')))
    expect(readFileSync(join(to, 'Local Storage/leveldb/1.log'), 'utf8')).toBe('Local Storage/leveldb/1.log')
  })

  it('skips an entry that does not exist, and replaces an old folder', async () => {
    put('Cookies')
    mkdirSync(to)
    writeFileSync(join(to, 'old'), '')
    await copyFiles(from, to)
    expect(files(to)).toEqual(['Cookies'])
  })

  it('starts again when a file changes its name during the copy', async () => {
    put('Local Storage/leveldb/1.ldb')
    vi.mocked(cpSync).mockImplementationOnce((...args) => {
      real(...args)
      renameSync(join(from, 'Local Storage/leveldb/1.ldb'), join(from, 'Local Storage/leveldb/2.ldb'))
    })
    await copyFiles(from, to)
    expect(files(to)).toEqual(['Local Storage', 'Local Storage/leveldb', 'Local Storage/leveldb/2.ldb'])
  })

  it('starts again when the cookies are written during the copy', async () => {
    put('Cookies', 'old')
    vi.mocked(cpSync).mockImplementationOnce((...args) => {
      real(...args)
      put('Cookies', 'newer')
    })
    await copyFiles(from, to)
    expect(readFileSync(join(to, 'Cookies'), 'utf8')).toBe('newer')
  })

  it('gives up after 10 tries', async () => {
    put('IndexedDB/a.leveldb/0')
    let n = 0
    vi.mocked(cpSync).mockImplementation((...args) => {
      real(...args)
      put(`IndexedDB/a.leveldb/${++n}`)
    })
    await expect(copyFiles(from, to)).rejects.toThrow('a page keeps saving data. Try again.')
    expect(n).toBe(10)
  })

  it('throws any other error at once', async () => {
    put('Cookies')
    vi.mocked(cpSync).mockImplementation(() => {
      throw Object.assign(new Error('no space left'), { code: 'ENOSPC' })
    })
    await expect(copyFiles(from, to)).rejects.toThrow('no space left')
    expect(cpSync).toHaveBeenCalledTimes(1)
    expect(existsSync(join(to, 'Cookies'))).toBe(false)
  })
})

describe('addCookies', () => {
  it('keeps the domain only for a domain cookie, and goes on after a refused one', async () => {
    const set = vi.fn().mockRejectedValueOnce(new Error('refused'))
    const cookie = (name: string, domain: string, hostOnly: boolean): Cookie => ({
      name, value: '1', domain, hostOnly, path: '/', secure: true, httpOnly: true, sameSite: 'lax', session: true
    })
    await addCookies({ cookies: { set } } as unknown as Session, [
      cookie('bad', 'a.com', true),
      cookie('__Host-id', 'a.com', true),
      cookie('wide', '.b.com', false)
    ])
    const [, host, wide] = set.mock.calls.map(([details]) => details)
    expect(host).toEqual({ url: 'https://a.com/', name: '__Host-id', value: '1', path: '/', secure: true, httpOnly: true, sameSite: 'lax' })
    expect(wide).toMatchObject({ url: 'https://b.com/', domain: '.b.com' })
  })
})
