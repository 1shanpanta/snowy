import { beforeEach, describe, expect, it, vi } from 'vitest'
import { appState, byClass, byText, event, findAll, mount, propsOf } from './test-dom'
import type { Bookmark } from '../shared/bookmarks'
import { DEFAULT_LOOK, paletteOf } from '../shared/look'
import App from './App'
import BookmarksPanel from './BookmarksPanel'
import { InspectBar } from './Inspect'
import Palette from './Palette'

/** What Chromium sends while an input method has text that is not committed yet. */
const composing = (key: string, extra: object = {}) => event({ key, shiftKey: false, nativeEvent: { isComposing: true, keyCode: 229 }, ...extra })

const state = appState({ groups: [], tabs: [], activeTabId: null })

const bookmark: Bookmark = { title: 'Docs', url: 'https://example.com/', folder: [] }
const run = vi.fn()
const close = vi.fn()
const snowy = {
  getState: async () => state, onState: () => () => undefined, onNotice: () => () => undefined,
  downloads: async () => [], onDownloads: () => () => undefined, onShowDownloads: () => () => undefined,
  addSpace: vi.fn(), toggleInspect: vi.fn(), navigate: vi.fn(), open: vi.fn(),
  bookmarksList: async () => [bookmark], onBookmarks: () => () => undefined,
  suggest: async () => ({ bookmarks: [], history: [] }), showSuggestions: vi.fn(), hideSuggestions: vi.fn(), onSuggestion: () => () => undefined
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(window, { snowy, snowyPalette: { run, close, search: async () => ({ bookmarks: [], history: [] }) } })
})

describe('keys while an input method is composing', () => {
  it('Enter does not run a command bar item', async () => {
    const page = await mount(<Palette data={{ tabs: [], available: ['new-tab'], colors: paletteOf(DEFAULT_LOOK) }} />)
    const input = findAll(page.container, (n) => n.nodeName === 'INPUT')[0]!
    await page.act(() => propsOf(input).onChange(event({ target: { value: 'にほん' } })))
    await page.act(() => propsOf(byClass(page.container, 'palette')[0]!).onKeyDown(composing('Enter')))
    expect(run).not.toHaveBeenCalled()
  })

  it('Escape does not close the command bar', async () => {
    const page = await mount(<Palette data={{ tabs: [], available: ['new-tab'], colors: paletteOf(DEFAULT_LOOK) }} />)
    await page.act(() => propsOf(byClass(page.container, 'palette')[0]!).onKeyDown(composing('Escape')))
    expect(close).not.toHaveBeenCalled()
  })

  it('Enter does not save a space name', async () => {
    const page = await mount(<App />)
    await page.act(() => propsOf(byText(page.container, 'button', 'New space')).onClick(event()))
    const input = byClass(page.container, 'name-input')[0]!
    await page.act(() => propsOf(input).onKeyDown(composing('Enter', { currentTarget: { value: 'しごと' } })))
    expect(snowy.addSpace).not.toHaveBeenCalled()
  })

  it('Shift+Enter does not leave the page from the address bar', async () => {
    const page = await mount(<App />)
    const form = byClass(page.container, 'address')[0]!
    const input = findAll(form, (n) => n.nodeName === 'INPUT')[0]!
    await page.act(() => propsOf(input).onChange(event({ target: { value: 'にほん' } })))
    await page.act(() => propsOf(input).onKeyDown(composing('Enter', { shiftKey: true })))
    expect(snowy.open).not.toHaveBeenCalled()
  })

  it('the arrows and Escape leave the list under the address field alone', async () => {
    const page = await mount(<App />)
    const input = findAll(byClass(page.container, 'address')[0]!, (n) => n.nodeName === 'INPUT')[0]!
    await page.act(() => propsOf(input).onChange(event({ target: { value: 'にほん' } })))
    const drawn = snowy.showSuggestions.mock.calls.length
    await page.act(() => propsOf(input).onKeyDown(composing('ArrowDown')))
    await page.act(() => propsOf(input).onKeyDown(composing('Escape')))
    expect(snowy.showSuggestions.mock.calls.length).toBe(drawn)
    expect(snowy.hideSuggestions.mock.invocationCallOrder.at(-1) ?? 0).toBeLessThan(snowy.showSuggestions.mock.invocationCallOrder.at(-1)!)
  })

  it('Escape does not drop a bookmark edit', async () => {
    const page = await mount(<BookmarksPanel where={{ profileId: 'personal', groupId: 'personal-main' }} onHistory={() => undefined} />)
    const edit = findAll(page.container, (n) => n.getAttribute('aria-label') === 'Edit Docs')[0]!
    await page.act(() => propsOf(edit).onClick(event()))
    await page.act(() => propsOf(byClass(page.container, 'bookmark-edit')[0]!).onKeyDown(composing('Escape')))
    expect(byClass(page.container, 'bookmark-edit')).toHaveLength(1)
  })

  it('Escape does not end inspect mode from the note field', async () => {
    const page = await mount(<InspectBar inspect={{ phase: 'note', target: 'button "Buy"' }} />)
    const input = findAll(page.container, (n) => n.nodeName === 'INPUT')[0]!
    await page.act(() => propsOf(input).onKeyDown(composing('Escape')))
    expect(snowy.toggleInspect).not.toHaveBeenCalled()
  })
})
