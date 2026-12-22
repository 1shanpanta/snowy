import { beforeEach, describe, expect, it, vi } from 'vitest'
import { byClass, byText, event, findAll, mount, propsOf } from './test-dom'
import type { AppState } from '../shared/types'
import type { Bookmark } from '../shared/bookmarks'
import App from './App'
import BookmarksPanel from './BookmarksPanel'
import { InspectBar } from './Inspect'
import Palette from './Palette'

/** What Chromium sends while an input method has text that is not committed yet. */
const composing = (key: string, extra: object = {}) => event({ key, shiftKey: false, nativeEvent: { isComposing: true, keyCode: 229 }, ...extra })

const state = {
  profiles: [{ id: 'personal', name: 'Personal' }], groups: [], tabs: [], activeTabId: null, closedCount: {},
  agentsStopped: false, update: null, home: false, inspect: { phase: 'off' }, devices: false, sidebar: true, agents: [], questions: [],
  toast: null, mentions: [], recipeRuns: [], activity: 0, recording: null
} as unknown as AppState

const bookmark: Bookmark = { title: 'Docs', url: 'https://example.com/', folder: [] }
const run = vi.fn()
const close = vi.fn()
const snowy = {
  getState: async () => state, onState: () => () => undefined, onNotice: () => () => undefined,
  addSpace: vi.fn(), toggleInspect: vi.fn(), navigate: vi.fn(), open: vi.fn(),
  bookmarksList: async () => [bookmark], onBookmarks: () => () => undefined
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(window, { snowy, snowyPalette: { run, close, searchBookmarks: async () => [] } })
})

describe('keys while an input method is composing', () => {
  it('Enter does not run a command bar item', async () => {
    const page = await mount(<Palette data={{ tabs: [], available: ['new-tab'] }} />)
    const input = findAll(page.container, (n) => n.nodeName === 'INPUT')[0]!
    await page.act(() => propsOf(input).onChange(event({ target: { value: 'にほん' } })))
    await page.act(() => propsOf(byClass(page.container, 'palette')[0]!).onKeyDown(composing('Enter')))
    expect(run).not.toHaveBeenCalled()
  })

  it('Escape does not close the command bar', async () => {
    const page = await mount(<Palette data={{ tabs: [], available: ['new-tab'] }} />)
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

  it('Escape does not drop a bookmark edit', async () => {
    const page = await mount(<BookmarksPanel where={{ profileId: 'personal', groupId: 'personal-main' }} />)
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
