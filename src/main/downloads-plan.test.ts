import { describe, expect, it } from 'vitest'
import { AgentDownloads, downloadFolder, mediaMenuItem, safeFileName, sidecarPath, ToastSlot, uniquePath } from './downloads-plan'

describe('safeFileName', () => {
  it('keeps a plain name', () => {
    expect(safeFileName('report.pdf')).toBe('report.pdf')
  })

  it('cannot leave the folder', () => {
    expect(safeFileName('../../etc/passwd')).not.toMatch(/[/\\]/)
    expect(safeFileName('..\\x.txt')).not.toMatch(/[/\\]/)
  })

  it('drops leading dots, control characters and an empty name', () => {
    expect(safeFileName('..hidden')).toBe('hidden')
    expect(safeFileName('a\nb.txt')).toBe('a_b.txt')
    expect(safeFileName('...')).toBe('download')
  })

  it('cuts a long name from the front so the extension stays', () => {
    const name = safeFileName(`${'a'.repeat(400)}.pdf`)
    expect(name.length).toBe(200)
    expect(name.endsWith('.pdf')).toBe(true)
  })
})

describe('downloadFolder', () => {
  it('sends the user to Downloads and an agent to its own folder', () => {
    expect(downloadFolder('/d', null)).toBe('/d')
    expect(downloadFolder('/d', 'claude-code')).toBe('/d/snowy/claude-code')
  })
})

describe('uniquePath', () => {
  it('uses the name when it is free', () => {
    expect(uniquePath('/d', 'a.pdf', () => false)).toBe('/d/a.pdf')
  })

  it('numbers the name before the extension and skips taken numbers', () => {
    const taken = new Set(['/d/a.pdf', '/d/a (1).pdf'])
    expect(uniquePath('/d', 'a.pdf', (p) => taken.has(p))).toBe('/d/a (2).pdf')
  })

  it('numbers a name with no extension', () => {
    expect(uniquePath('/d', 'notes', (p) => p === '/d/notes')).toBe('/d/notes (1)')
  })
})

describe('sidecarPath', () => {
  it('sits next to the file', () => {
    expect(sidecarPath('/d/cat.jpg')).toBe('/d/cat.jpg.source.txt')
  })
})

describe('mediaMenuItem', () => {
  it('names the action by the kind of media', () => {
    expect(mediaMenuItem('image', 'https://a.test/c.png')).toEqual({ label: 'Save image', url: 'https://a.test/c.png' })
    expect(mediaMenuItem('video', 'http://a.test/c.mp4')?.label).toBe('Save video')
  })

  it('offers nothing for other media or non-web addresses', () => {
    expect(mediaMenuItem('audio', 'https://a.test/c.mp3')).toBeNull()
    expect(mediaMenuItem('none', 'https://a.test/')).toBeNull()
    expect(mediaMenuItem('video', 'blob:https://a.test/1')).toBeNull()
    expect(mediaMenuItem('image', 'data:image/png;base64,AA')).toBeNull()
    expect(mediaMenuItem('image', 'not a url')).toBeNull()
  })
})

describe('AgentDownloads', () => {
  it('reports only the files of the asking agent', () => {
    const log = new AgentDownloads()
    log.start('a')
    log.finish('a', '/d/snowy/a/x.pdf')
    expect(log.last('a')).toEqual({ path: '/d/snowy/a/x.pdf', pending: 0 })
    expect(log.last('b')).toEqual({ path: null, pending: 0 })
  })

  it('returns the newest file and counts the running ones', () => {
    const log = new AgentDownloads()
    log.start('a')
    log.finish('a', '/one')
    log.start('a')
    log.start('a')
    expect(log.last('a')).toEqual({ path: '/one', pending: 2 })
    log.finish('a', '/two')
    log.finish('a', null)
    expect(log.last('a')).toEqual({ path: '/two', pending: 0 })
  })
})

describe('ToastSlot', () => {
  const note = (name: string) => ({ name, path: `/d/${name}`, ok: true, by: null })

  it('shows the newest download and replaces the older one', () => {
    const slot = new ToastSlot()
    slot.show(note('a'))
    slot.show(note('b'))
    expect(slot.current()?.name).toBe('b')
  })

  it('dismisses by id and ignores a stale id', () => {
    const slot = new ToastSlot()
    const first = slot.show(note('a'))
    const second = slot.show(note('b'))
    expect(slot.dismiss(first.id)).toBe(false)
    expect(slot.current()?.name).toBe('b')
    expect(slot.dismiss(second.id)).toBe(true)
    expect(slot.current()).toBeNull()
  })
})
