import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const menus = vi.hoisted(() => ({ clicks: [] as (() => void)[] }))
const finder = vi.hoisted(() => [] as string[])
vi.mock('electron', () => ({
  Menu: {
    buildFromTemplate: (items: { click: () => void }[]) => ({ popup: () => menus.clicks.push(items[0]!.click) })
  },
  shell: { showItemInFolder: (path: string) => void finder.push(path) }
}))

import type { DownloadEntry } from '../shared/downloads'
import { Downloads } from './downloads'
import { FakeDownload } from './fake-electron'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'snowy-dl-'))
  menus.clicks = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function setup(owner: string | null) {
  const asked: string[] = []
  const session = Object.assign(new EventEmitter(), { downloadURL: (url: string) => void asked.push(url) })
  const wc = Object.assign(new EventEmitter(), { session, downloadURL: () => undefined })
  const opened: string[] = []
  const notices: string[] = []
  const sent: { list: DownloadEntry[]; progress: number }[] = []
  /** One entry for each time the toast changed. */
  const changes: true[] = []
  const downloads = new Downloads({
    downloadsDir: () => dir,
    ownerOf: () => owner,
    window: () => ({}) as never,
    onChange: () => changes.push(true),
    openTab: (path) => opened.push(path),
    notify: (text) => notices.push(text),
    onList: (list, progress) => sent.push({ list, progress })
  })
  downloads.watch(wc as never)
  /** Fires will-download as Electron does. A retry from the session has no page. */
  const start = (url: string, name: string, source: object | null = wc): FakeDownload => {
    const item = new FakeDownload(url, name)
    session.emit('will-download', {}, item, source)
    return item
  }
  const begin = (url: string, name: string, source: object = wc): string => start(url, name, source).path
  const rows = () => downloads.list.entries()
  return { wc, begin, start, rows, downloads, asked, opened, notices, sent, changes }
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

it('ends a save from a save box that stopped as failed, says so once, and retries to the same path', async () => {
  const { wc, start, rows, downloads, changes } = setup(null)
  const url = 'https://a.test/a'
  const picked = join(dir, 'a.pdf')
  downloads.saveTo(wc as never, url, picked)
  const item = start(url, 'a.pdf')
  item.resumable = true
  item.arrive(1, 4)
  await new Promise(setImmediate)
  expect(item.cancelled).toBe(false)
  item.state = 'interrupted'
  item.emit('updated', {}, 'interrupted')
  // Chromium does not allow a cancel inside its own event.
  expect(item.cancelled).toBe(false)
  await new Promise(setImmediate)
  expect(item.cancelled).toBe(true)
  expect(downloads.toast()).toMatchObject({ name: 'a.pdf', ok: false, page: true })
  expect(changes).toHaveLength(1)
  expect(rows()).toMatchObject([{ state: 'failed', canRetry: true }])
  downloads.list.run(rows()[0]!.id, 'retry')
  expect(start(url, 'other.pdf', null).path).toBe(picked)
})

it('says nothing when the user cancels a save from a save box in the list', () => {
  const { wc, start, rows, downloads } = setup(null)
  downloads.saveTo(wc as never, 'https://a.test/a', join(dir, 'a.pdf'))
  start('https://a.test/a', 'a.pdf')
  downloads.list.run(rows()[0]!.id, 'cancel')
  expect(rows()).toMatchObject([{ state: 'cancelled' }])
  expect(downloads.toast()).toBeNull()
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

it('writes no name or password to the source file of a saved image', () => {
  const { wc, start } = setup(null)
  const url = 'http://ada:fake-pass@a.test/cat.png'
  wc.emit('context-menu', {}, { mediaType: 'image', srcURL: url })
  menus.clicks.forEach((click) => click())
  const item = start(url, 'cat.png')
  item.finish('completed')
  expect(readFileSync(`${item.path}.source.txt`, 'utf8')).toBe('http://a.test/cat.png')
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

it('lists downloads newest first, with who asked and how far they are', () => {
  const { start, rows } = setup('bot')
  const first = start('https://a.test/a', 'a.zip')
  start('https://a.test/b', 'b.zip')
  first.arrive(30, 120)
  expect(rows().map((row) => [row.name, row.state, row.by])).toEqual([
    ['b.zip', 'running', 'bot'],
    ['a.zip', 'running', 'bot']
  ])
  expect(rows()[1]).toMatchObject({ received: 30, total: 120 })
  first.finish('completed')
  expect(rows()[1]).toMatchObject({ state: 'done', received: 30, canRetry: false })
})

it('sends bytes that arrive at most 4 times a second, and only a list that changed', () => {
  vi.useFakeTimers()
  const { start, sent } = setup(null)
  const item = start('https://a.test/a', 'a.zip')
  sent.length = 0
  for (let n = 1; n <= 50; n++) item.arrive(n, 100)
  expect(sent).toEqual([])
  vi.advanceTimersByTime(250)
  expect(sent.map(({ list, progress }) => [list[0]!.received, progress])).toEqual([[50, 0.5]])
  item.arrive(50, 100)
  vi.advanceTimersByTime(250)
  expect(sent).toHaveLength(1)
  item.finish('completed')
  vi.advanceTimersByTime(250)
  expect(sent.at(-1)!.progress).toBe(-1)
  vi.useRealTimers()
})

it('pauses, resumes and cancels, and does nothing for an action that does not fit', () => {
  vi.useFakeTimers()
  const { start, rows, downloads, sent } = setup(null)
  const item = start('https://a.test/a', 'a.zip')
  item.arrive(1, 2)
  const { id } = rows()[0]!
  downloads.list.run(id, 'resume')
  downloads.list.run(id, 'remove')
  downloads.list.run(id, 'open')
  expect(rows()[0]?.state).toBe('running')
  downloads.list.run(id, 'pause')
  expect(rows()[0]?.state).toBe('paused')
  // A paused download does not move the Dock bar, and it still counts at quit.
  vi.advanceTimersByTime(250)
  expect([sent.at(-1)!.progress, downloads.list.unfinished()]).toEqual([-1, 1])
  downloads.list.run(id, 'resume')
  expect(rows()[0]?.state).toBe('running')
  downloads.list.run(id, 'cancel')
  expect([rows()[0]?.state, item.cancelled, downloads.list.unfinished()]).toEqual(['cancelled', true, 0])
  downloads.list.run(id, 'retry')
  expect(rows()[0]?.state).toBe('cancelled')
  vi.useRealTimers()
})

it('retries a failed download for the same agent, and takes the failed row out', () => {
  const { start, rows, downloads, asked } = setup('bot')
  start('https://a.test/a', 'a.zip').finish('interrupted')
  const failed = rows()[0]!
  expect(failed).toMatchObject({ state: 'failed', canRetry: true })
  downloads.list.run(failed.id, 'retry')
  expect(asked).toEqual(['https://a.test/a'])
  const again = start('https://a.test/a', 'a.zip', null)
  expect(relative(dir, again.path)).toBe(join('snowy', 'bot', 'a.zip'))
  expect(rows().map((row) => [row.state, row.by])).toEqual([['running', 'bot']])
  expect(downloads.last('bot').pending).toBe(1)
})

it('asks once for a retry that is clicked twice, and shows the row as starting', () => {
  const { start, rows, downloads, asked } = setup(null)
  start('https://a.test/a', 'a.zip').finish('interrupted')
  const { id } = rows()[0]!
  downloads.list.run(id, 'retry')
  downloads.list.run(id, 'retry')
  expect(asked).toEqual(['https://a.test/a'])
  expect(rows()).toMatchObject([{ id, state: 'running', waiting: true, canRetry: false }])
  expect(downloads.list.unfinished()).toBe(1)
})

it('cancels a retry that has not started, and the old one claims no later retry', () => {
  const { start, rows, downloads } = setup('bot')
  start('https://a.test/a', 'a.zip').finish('interrupted')
  start('https://a.test/a', 'a.zip').finish('interrupted')
  const [newer, older] = rows()
  downloads.list.run(older!.id, 'retry')
  downloads.list.run(older!.id, 'cancel')
  expect(rows()[1]).toMatchObject({ state: 'cancelled' })
  downloads.list.run(newer!.id, 'retry')
  const item = start('https://a.test/a', 'a.zip', null)
  expect(item.cancelled).toBe(false)
  expect(rows().map((row) => [row.state, row.id === older!.id])).toEqual([
    ['running', false],
    ['cancelled', true]
  ])
})

it('ends a download that starts after its retry was cancelled', () => {
  const { start, rows, downloads } = setup(null)
  start('https://a.test/a', 'a.zip').finish('interrupted')
  downloads.list.run(rows()[0]!.id, 'retry')
  downloads.list.run(rows()[0]!.id, 'cancel')
  const item = start('https://a.test/a', 'a.zip', null)
  expect([item.cancelled, item.path]).toEqual([true, ''])
  expect(rows().map((row) => row.state)).toEqual(['cancelled'])
})

it("does not keep an agent's broken download as pending, and tells the user once", () => {
  const { start, downloads, changes } = setup('bot')
  const item = start('https://a.test/a', 'a.zip')
  item.resumable = true
  const breakOff = () => {
    item.state = 'interrupted'
    item.arrive(1, 2)
  }
  changes.length = 0
  breakOff()
  breakOff()
  expect(downloads.last('bot').pending).toBe(0)
  expect(downloads.toast()).toMatchObject({ ok: false, by: 'bot' })
  item.resume()
  item.arrive(1, 2)
  expect(downloads.last('bot').pending).toBe(1)
  breakOff()
  expect(changes).toHaveLength(1)
  item.resume()
  item.arrive(2, 2)
  writeFileSync(item.path, 'ok')
  item.finish('completed')
  expect(downloads.last('bot')).toEqual({ path: item.path, pending: 0 })
  expect(downloads.toast()).toMatchObject({ ok: true })
})

it('sends a burst of downloads as few lists, and keeps at most 100 when they end', () => {
  vi.useFakeTimers()
  const { start, rows, sent } = setup(null)
  const items = Array.from({ length: 1000 }, (_, n) => start(`https://a.test/${n}`, `${n}.zip`))
  items.forEach((item) => item.finish('completed'))
  expect(sent).toHaveLength(1)
  expect(rows()).toHaveLength(100)
  vi.advanceTimersByTime(250)
  expect(sent.map(({ list }) => list.length)).toEqual([1, 100])
  vi.useRealTimers()
})

it('keeps the source file when a saved image is retried', () => {
  const { wc, start, rows, downloads } = setup('bot')
  const url = 'https://a.test/cat.png'
  wc.emit('context-menu', {}, { mediaType: 'image', srcURL: url })
  menus.clicks.forEach((click) => click())
  start(url, 'cat.png').finish('interrupted')
  downloads.list.run(rows()[0]!.id, 'retry')
  const again = start(url, 'cat.png', null)
  again.finish('completed')
  expect(rows()[0]?.by).toBeNull()
  expect(readFileSync(`${again.path}.source.txt`, 'utf8')).toBe(url)
})

it('does not give a retry to the download of a page', () => {
  const { start, rows, downloads } = setup(null)
  start('https://a.test/a', 'a.zip').finish('interrupted')
  downloads.list.run(rows()[0]!.id, 'retry')
  start('https://a.test/a', 'a.zip')
  expect(rows().map((row) => row.waiting)).toEqual([undefined, true])
})

it('offers no retry for a download that a web address cannot give again', () => {
  const { start, rows } = setup(null)
  start('blob:https://a.test/1', 'a.zip').finish('interrupted')
  expect(rows()[0]).toMatchObject({ state: 'failed', canRetry: false })
})

it('goes on with a broken download that can, and ends it when it leaves the list', () => {
  const { start, rows, downloads, asked } = setup(null)
  const item = start('https://a.test/a', 'a.zip')
  item.resumable = true
  item.state = 'interrupted'
  expect(rows()[0]).toMatchObject({ state: 'failed', canRetry: true })
  downloads.list.run(rows()[0]!.id, 'retry')
  expect([rows()[0]?.state, asked]).toEqual(['running', []])
  item.state = 'interrupted'
  downloads.list.run(rows()[0]!.id, 'remove')
  expect([rows(), item.cancelled]).toEqual([[], true])
})

it.each([
  ['a picture', 'cat.png', true],
  ['a PDF', 'a.pdf', true],
  ['an app', 'Setup.app', false],
  ['a shell script', 'run.command', false],
  ['a disk image', 'a.dmg', false],
  ['a web page, which can run scripts', 'page.html', false],
  ['an SVG, which can run scripts', 'logo.SVG', false]
])('opens %s from the list without running anything', (_name, name, inTab) => {
  const { start, rows, downloads, opened, notices } = setup(null)
  const item = start('https://a.test/a', name)
  writeFileSync(item.path, 'x')
  item.finish('completed')
  finder.length = 0
  downloads.list.run(rows()[0]!.id, 'open')
  expect(opened).toEqual(inTab ? [item.path] : [])
  expect(finder).toEqual(inTab ? [] : [item.path])
  expect(notices).toEqual(inTab ? [] : [`${name} was not opened. Shown in Finder`])
})

it('says when a downloaded file is gone', () => {
  const { start, rows, downloads, opened, notices } = setup(null)
  start('https://a.test/a', 'cat.png').finish('completed')
  finder.length = 0
  downloads.list.run(rows()[0]!.id, 'open')
  downloads.list.run(rows()[0]!.id, 'reveal')
  expect([opened, finder]).toEqual([[], []])
  expect(notices).toEqual(['cat.png is not there anymore', 'cat.png is not there anymore'])
})

it('clears what is finished, keeps what runs, and keeps at most 100', () => {
  const { start, rows, downloads } = setup(null)
  const running = start('https://a.test/run', 'run.zip')
  for (let n = 0; n < 120; n++) start(`https://a.test/${n}`, `${n}.zip`).finish('completed')
  expect(rows()).toHaveLength(100)
  expect(rows().at(-1)?.name).toBe('run.zip')
  downloads.list.clear()
  expect(rows().map((row) => row.name)).toEqual(['run.zip'])
  expect(running.cancelled).toBe(false)
})

it('shows a file name with no character that turns the text around', () => {
  const { start, rows } = setup(null)
  start('https://a.test/a', 'photo\u202Egnp.command')
  expect(rows()[0]?.name).toBe('photo gnp.command')
})
