import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSaver, createTabSaver, parseTabs, readTabs, serializeTabs, type SavedState } from './persist'

const state: SavedState = {
  groups: [{ id: 'g1', profileId: 'work', name: 'Docs' }],
  tabs: [
    { id: 't1', profileId: 'work', groupId: 'g1', url: 'https://a.com/', title: 'A', favicon: 'https://a.com/f.ico' },
    { id: 't2', profileId: 'work', groupId: 'work-main', url: 'file:///tmp/x.txt', title: '', favicon: null }
  ],
  activeTabId: 't2'
}

const parse = (text: string) => parseTabs(JSON.parse(text) as Record<string, unknown>)

describe('parseTabs', () => {
  it('reads back what serializeTabs wrote', () => {
    expect(parse(serializeTabs(state))).toEqual(state)
  })

  it('skips a bad entry and keeps the good ones', () => {
    const text = JSON.stringify({
      version: 1,
      groups: [{ id: 'g1', profileId: 'work', name: 'Docs' }, { id: 5 }, null, { id: 'g1', profileId: 'work', name: 'Again' }],
      tabs: [
        null,
        { id: 'a', profileId: 'work', groupId: 'g1', url: 'https://ok.com', title: 'ok', favicon: null },
        { id: 'a', profileId: 'work', groupId: 'g1', url: 'https://dup.com', title: 'dup', favicon: null },
        { id: 'b', profileId: 'work', groupId: 'g1', url: 'javascript:alert(1)', title: 'x', favicon: null },
        { id: 'c', profileId: 'work', groupId: 'g1', url: 'not a url', title: 'x', favicon: null },
        { id: 'd', profileId: 7, groupId: 'g1', url: 'https://ok.com', title: 'x', favicon: null }
      ],
      activeTabId: 'a'
    })
    const parsed = parse(text)
    expect(parsed.groups.map((g) => g.name)).toEqual(['Docs'])
    expect(parsed.tabs.map((t) => t.id)).toEqual(['a'])
    expect(parsed.tabs[0]?.title).toBe('ok')
  })

  it('keeps a saved pin, and takes only true as one', () => {
    const pins = [true, 'yes', 1, false].map((pinned, n) => ({ ...state.tabs[0]!, id: `p${n}`, pinned }))
    const parsed = parseTabs({ tabs: pins })
    expect(parsed.tabs.map((tab) => tab.pinned)).toEqual([true, undefined, undefined, undefined])
  })

  it('keeps a tab with a long address', () => {
    const url = `https://a.com/play/#code/${'x'.repeat(9000)}`
    const long = { ...state, tabs: [{ ...state.tabs[0]!, url }], activeTabId: null }
    expect(parse(serializeTabs(long)).tabs[0]?.url).toBe(url)
  })

  it('drops an active id that no saved tab has', () => {
    const text = JSON.stringify({ version: 1, groups: [], tabs: state.tabs, activeTabId: 'ghost' })
    expect(parse(text).activeTabId).toBeNull()
  })

  it('keeps only an http favicon and cuts a long title', () => {
    const tab = { id: 'a', profileId: 'p', groupId: 'g', url: 'https://ok.com', title: 'x'.repeat(1000) }
    const text = JSON.stringify({
      version: 1,
      groups: [],
      tabs: [
        { ...tab, favicon: 'javascript:alert(1)' },
        { ...tab, id: 'b', favicon: 'https://ok.com/f.ico' }
      ]
    })
    const [first, second] = parse(text).tabs
    expect(first?.favicon).toBeNull()
    expect(second?.favicon).toBe('https://ok.com/f.ico')
    expect(first?.title.length).toBeLessThan(1000)
  })
})

describe('readTabs', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'snowy-persist-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('gives an empty state for a missing file without an error', () => {
    const onError = vi.fn()
    expect(readTabs(join(dir, 'tabs.json'), onError)).toEqual({ groups: [], tabs: [], activeTabId: null })
    expect(onError).not.toHaveBeenCalled()
  })

  it('gives an empty state for a corrupt file', () => {
    const file = join(dir, 'tabs.json')
    writeFileSync(file, '{"version":1,"tabs":[{')
    expect(readTabs(file, vi.fn()).tabs).toEqual([])
  })

  it('reports a read error that is not a missing file', () => {
    const onError = vi.fn()
    const folder = join(dir, 'tabs.json')
    mkdirSync(folder)
    expect(readTabs(folder, onError).tabs).toEqual([])
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['is empty', ''],
    ['is cut off', '{"version":1,"tabs":[{'],
    ['is a list', '[]'],
    ['is null', 'null'],
    ['has another version', serializeTabs(state).replace('"version":1', '"version":2')],
    ['has no version', JSON.stringify({ groups: [], tabs: state.tabs })]
  ])('keeps a file that %s as .bad', (_name, text) => {
    const file = join(dir, 'tabs.json')
    writeFileSync(file, text)
    const onBad = vi.fn()
    expect(readTabs(file, onBad)).toEqual({ groups: [], tabs: [], activeTabId: null })
    expect(readFileSync(`${file}.bad`, 'utf8')).toBe(text)
    expect(existsSync(file)).toBe(false)
    expect(onBad).toHaveBeenCalledTimes(1)
  })

  it('reads back a saved state', () => {
    const file = join(dir, 'tabs.json')
    writeFileSync(file, serializeTabs(state))
    expect(readTabs(file, vi.fn())).toEqual(state)
  })
})

describe('createTabSaver', () => {
  let dir: string
  let file: string
  beforeEach(() => {
    vi.useFakeTimers()
    dir = mkdtempSync(join(tmpdir(), 'snowy-persist-'))
    file = join(dir, 'tabs.json')
  })
  afterEach(() => {
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
  })

  it('writes once after a burst of changes, with mode 0600', () => {
    let reads = 0
    const saver = createTabSaver(file, () => (reads++, state), 1000, () => undefined)
    saver.schedule()
    vi.advanceTimersByTime(600)
    saver.schedule()
    vi.advanceTimersByTime(600)
    expect(reads).toBe(0)
    vi.advanceTimersByTime(500)
    expect(reads).toBe(1)
    expect(parse(readFileSync(file, 'utf8'))).toEqual(state)
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  it('writes within seconds while changes never stop', () => {
    const saver = createTabSaver(file, () => state, 1000, () => undefined)
    for (let n = 0; n < 30; n++) {
      saver.schedule()
      vi.advanceTimersByTime(500)
    }
    expect(existsSync(file)).toBe(true)
  })

  it('flush writes at once, and does nothing when no write waits', () => {
    const saver = createTabSaver(file, () => state, 1000, () => undefined)
    saver.flush()
    expect(() => statSync(file)).toThrow()
    saver.schedule()
    saver.flush()
    expect(parse(readFileSync(file, 'utf8'))).toEqual(state)
  })

  it('does not rewrite an unchanged state', () => {
    const saver = createTabSaver(file, () => state, 1000, () => undefined)
    saver.schedule()
    vi.advanceTimersByTime(1000)
    writeFileSync(file, 'marker')
    saver.schedule()
    vi.advanceTimersByTime(1000)
    expect(readFileSync(file, 'utf8')).toBe('marker')
  })

  it('reports a failed write and tries again at the next change', () => {
    const errors: unknown[] = []
    const saver = createTabSaver(join(dir, 'missing', 'tabs.json'), () => state, 1000, (e) => errors.push(e))
    saver.schedule()
    vi.advanceTimersByTime(1000)
    expect(errors).toHaveLength(1)
    saver.schedule()
    vi.advanceTimersByTime(1000)
    expect(errors).toHaveLength(2)
  })
})

describe('createSaver save', () => {
  let dir: string
  let file: string
  beforeEach(() => {
    vi.useFakeTimers()
    dir = mkdtempSync(join(tmpdir(), 'snowy-persist-'))
    file = join(dir, 'history.json')
  })
  afterEach(() => {
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
  })

  it('writes at once, also the same text as before, and stops the write that waits', () => {
    let reads = 0
    const saver = createSaver(file, () => (reads++, 'text'), 1000, () => undefined)
    saver.save()
    writeFileSync(file, 'marker')
    saver.schedule()
    saver.save()
    expect(readFileSync(file, 'utf8')).toBe('text')
    vi.advanceTimersByTime(20_000)
    expect(reads).toBe(2)
  })

  it('remembers what it wrote', () => {
    const saver = createSaver(file, () => 'text', 1000, () => undefined)
    saver.save()
    writeFileSync(file, 'marker')
    saver.schedule()
    vi.advanceTimersByTime(1000)
    expect(readFileSync(file, 'utf8')).toBe('marker')
  })

  it('throws when the write fails', () => {
    const onError = vi.fn()
    const saver = createSaver(join(dir, 'missing', 'history.json'), () => 'text', 1000, onError)
    expect(() => saver.save()).toThrow()
    expect(onError).not.toHaveBeenCalled()
  })
})
