import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const menus = vi.hoisted(() => ({ clicks: [] as (() => void)[] }))
vi.mock('electron', () => ({
  Menu: {
    buildFromTemplate: (items: { click: () => void }[]) => ({ popup: () => menus.clicks.push(items[0]!.click) })
  }
}))

import { Downloads } from './downloads'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'snowy-dl-'))
  menus.clicks = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function setup(owner: string | null) {
  const session = new EventEmitter()
  const wc = Object.assign(new EventEmitter(), { session, downloadURL: () => undefined })
  const onChange = vi.fn()
  const downloads = new Downloads({ downloadsDir: () => dir, ownerOf: () => owner, window: () => ({}) as never, onChange })
  downloads.watch(wc as never)
  /** Every download that started, in order. */
  const items: (EventEmitter & { cancel: () => void })[] = []
  /** Fires will-download as Electron does, and returns the save path the app picked. */
  const begin = (url: string, name: string, source: object = wc): string => {
    let path = ''
    const item = Object.assign(new EventEmitter(), {
      getURLChain: () => [url],
      getURL: () => url,
      getFilename: () => name,
      setSavePath: (p: string) => (path = p),
      canResume: () => true,
      cancel: vi.fn(() => void item.emit('done', {}, 'cancelled'))
    })
    items.push(item)
    session.emit('will-download', {}, item, source)
    return path
  }
  return { wc, begin, downloads, items, onChange }
}

it('holds the path picked in a save box, so no other download gets it', () => {
  const { wc, begin, downloads } = setup(null)
  const picked = join(dir, 'report.pdf')
  downloads.saveTo(wc as never, 'https://a.test/mine', picked)
  // The server of the picked file has not answered yet.
  expect(basename(begin('https://b.test/other', 'report.pdf'))).toBe('report (1).pdf')
  expect(begin('https://a.test/mine', 'x.pdf')).toBe(picked)
  expect(basename(begin('https://c.test/other', 'report.pdf'))).toBe('report (2).pdf')
})

it('dismisses a toast by id and ignores a stale id', () => {
  const { downloads } = setup(null)
  downloads.announceRecording('/d/a.mp4')
  const first = downloads.toast()!.id
  downloads.announceRecording('/d/b.mp4')
  downloads.dismiss(first)
  expect(downloads.toast()?.name).toBe('b.mp4')
  downloads.dismiss(downloads.toast()!.id)
  expect(downloads.toast()).toBeNull()
})

it('treats two quick saves of one image both as saves by the user', () => {
  const { wc, begin } = setup('claude-code')
  const url = 'https://a.test/cat.png'
  // The server is slow, so the user saves again before the first answer arrives.
  wc.emit('context-menu', {}, { mediaType: 'image', srcURL: url })
  wc.emit('context-menu', {}, { mediaType: 'image', srcURL: url })
  menus.clicks.forEach((click) => click())
  expect(relative(dir, begin(url, 'cat.png'))).toBe('cat.png')
  expect(relative(dir, begin(url, 'cat.png'))).toBe('cat (1).png')
  // Both saves started, so the next download of the address belongs to the agent again.
  expect(relative(dir, begin(url, 'cat.png'))).toBe(join('snowy', 'claude-code', 'cat.png'))
})

it("does not give a save that never started to another page's download", () => {
  const { wc, begin } = setup('claude-code')
  const url = 'https://a.test/cat.png'
  wc.emit('context-menu', {}, { mediaType: 'image', srcURL: url })
  menus.clicks.forEach((click) => click())
  expect(relative(dir, begin(url, 'cat.png', {}))).toBe(join('snowy', 'claude-code', 'cat.png'))
})

it('cancels a save from a save box that stopped, and says so once', async () => {
  const { wc, begin, downloads, items, onChange } = setup(null)
  downloads.saveTo(wc as never, 'https://a.test/a', join(dir, 'a.pdf'))
  begin('https://a.test/a', 'a.pdf')
  items[0]!.emit('updated', {}, 'progressing')
  await new Promise(setImmediate)
  expect(items[0]!.cancel).not.toHaveBeenCalled()
  items[0]!.emit('updated', {}, 'interrupted')
  // Chromium does not allow a cancel inside its own event.
  expect(items[0]!.cancel).not.toHaveBeenCalled()
  await new Promise(setImmediate)
  expect(items[0]!.cancel).toHaveBeenCalledTimes(1)
  expect(downloads.toast()).toMatchObject({ name: 'a.pdf', ok: false, page: true })
  expect(onChange).toHaveBeenCalledTimes(1)
})

it('forgets a save that never started once the same address is saved again', () => {
  const { wc, begin, downloads } = setup(null)
  const url = 'https://a.test/a'
  downloads.saveTo(wc as never, url, join(dir, 'first.pdf'))
  downloads.saveTo(wc as never, url, join(dir, 'second.pdf'))
  expect(begin(url, 'a.pdf')).toBe(join(dir, 'second.pdf'))
  expect(begin(url, 'first.pdf')).toBe(join(dir, 'first.pdf'))
})

it('forgets a save that never started once the page moves on', () => {
  const { wc, begin, downloads } = setup(null)
  downloads.saveTo(wc as never, 'https://a.test/a', join(dir, 'picked.pdf'))
  wc.emit('did-navigate')
  // It is a download like any other now, and the picked name is free again.
  expect(begin('https://a.test/a', 'a.pdf')).toBe(join(dir, 'a.pdf'))
  expect(begin('https://b.test/other', 'picked.pdf')).toBe(join(dir, 'picked.pdf'))
})

it('gives two running downloads different files when the names differ only in case', () => {
  const { begin } = setup(null)
  const first = begin('https://a.test/1', 'Report.pdf')
  const second = begin('https://a.test/2', 'report.pdf')
  expect(basename(second).toLowerCase()).not.toBe(basename(first).toLowerCase())
})

it("saves a screenshot in the agent's folder, and never over a file", () => {
  const { downloads, begin } = setup('bot')
  const first = downloads.save('bot', 'card-before', Buffer.from('one'))
  const second = downloads.save('bot', 'card-before', Buffer.from('two'))
  expect([relative(dir, first), relative(dir, second)]).toEqual([
    join('snowy', 'bot', 'card-before.jpg'),
    join('snowy', 'bot', 'card-before (1).jpg')
  ])
  expect(readFileSync(first, 'utf8')).toBe('one')
  // A running download holds its name before it is on disk.
  begin('https://a.test/x', 'x-after.jpg')
  expect(basename(downloads.save('bot', 'x-after', Buffer.from('')))).toBe('x-after (1).jpg')
})
