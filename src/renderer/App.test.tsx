import { beforeEach, describe, expect, it, vi } from 'vitest'
import { appState, byClass, byText, event, findAll, mount, propsOf, tab, type FakeNode } from './test-dom'
import type { PaletteMatches } from '../shared/palette'
import type { SuggestionEvent, SuggestionRow } from '../shared/suggestions'
import type { AppState } from '../shared/types'
import { NEW_TAB_URL } from '../shared/url'
import type { DownloadEntry } from '../shared/downloads'

const navigate = vi.fn()
const setSidebar = vi.fn()
const resumeAgents = vi.fn()
const focusPage = vi.fn()
const findStep = vi.fn()
const closeFind = vi.fn()
const moveTab = vi.fn()
const close = vi.fn()
const open = vi.fn()
const activate = vi.fn()
const showSuggestions = vi.fn()
const hideSuggestions = vi.fn()
const suggest = vi.fn<() => Promise<PaletteMatches>>()
let fromList: (event: SuggestionEvent) => void
const siteMenu = vi.fn()
const setDevices = vi.fn()
const download = vi.fn()
const clearDownloads = vi.fn()
const downloads = vi.fn<() => Promise<DownloadEntry[]>>(async () => [])
let showDownloads: () => void
let publishDownloads: (list: DownloadEntry[]) => void
const resetZoom = vi.fn()
let publish: (state: AppState) => void

/** `state.ts` keeps the last state in the module, so each test loads the app fresh. */
async function openApp(state: AppState) {
  vi.resetModules()
  const none = () => () => undefined
  Object.assign(window, {
    snowy: {
      getState: async () => state, onState: (cb: typeof publish) => ((publish = cb), () => undefined), onNotice: none, navigate,
      commandState: async () => ({ kind: 'ready' }), setSidebar, resumeAgents, focusPage, findStep, closeFind, moveTab, close, resetZoom,
      open, activate, suggest, showSuggestions, hideSuggestions, siteMenu,
      onSuggestion: (cb: typeof fromList) => ((fromList = cb), () => undefined),
      setDevices, download, clearDownloads, downloads,
      onDownloads: (cb: typeof publishDownloads) => ((publishDownloads = cb), () => undefined),
      onShowDownloads: (cb: typeof showDownloads) => ((showDownloads = cb), () => undefined)
    },
    snowyDevices: {
      list: async () => ({ devices: [], problems: [] }), watch: async () => null, onFrame: none, onFailure: none
    }
  })
  const { default: App } = await import('./App')
  return mount(<App />)
}
const addressForm = (root: FakeNode) => byClass(root, 'address')[0]!
const addressInput = (root: FakeNode) => findAll(addressForm(root), (n) => n.nodeName === 'INPUT')[0]!

beforeEach(() => {
  vi.clearAllMocks()
  suggest.mockResolvedValue({ bookmarks: [], history: [] })
})

describe('address bar', () => {
  const type = (text: string) => event({ target: { value: text } })

  it('keeps the text the user is typing when the page moves in the background', async () => {
    const page = await openApp(appState({}))
    await page.act(() => propsOf(addressInput(page.container)).onChange(type('github.com/el')))
    await page.act(() => publish(appState({ tabs: [tab({ url: 'https://example.com/next' })] })))
    expect(propsOf(addressInput(page.container)).value).toBe('github.com/el')
  })

  it('shows the new address after the typed text was used, and after a tab switch', async () => {
    const page = await openApp(appState({}))
    await page.act(() => propsOf(addressInput(page.container)).onChange(type('example.org')))
    await page.act(() => propsOf(addressForm(page.container)).onSubmit(event()))
    await page.act(() => publish(appState({ tabs: [tab({ url: 'https://example.org/' })] })))
    expect(propsOf(addressInput(page.container)).value).toBe('https://example.org/')
    await page.act(() => propsOf(addressInput(page.container)).onChange(type('half typed')))
    await page.act(() => publish(appState({ tabs: [tab({ id: 't2', url: 'https://other.example/' })], activeTabId: 't2' })))
    expect(propsOf(addressInput(page.container)).value).toBe('https://other.example/')
  })

  it('shows the address of the next page once the user left the field', async () => {
    const page = await openApp(appState({}))
    await page.act(() => propsOf(addressInput(page.container)).onChange(type('https://mybank.example')))
    await page.act(() => propsOf(addressInput(page.container)).onBlur(event()))
    await page.act(() => publish(appState({ tabs: [tab({ url: 'https://example.com/next' })] })))
    expect(propsOf(addressInput(page.container)).value).toBe('https://example.com/next')
  })

  it('shows the address of the next page after Point at Element took the field away', async () => {
    const page = await openApp(appState({}))
    await page.act(() => propsOf(addressInput(page.container)).onChange(type('mybank.example')))
    await page.act(() => publish(appState({ inspect: { phase: 'picking' } })))
    await page.act(() => publish(appState({})))
    await page.act(() => publish(appState({ tabs: [tab({ url: 'https://example.com/next' })] })))
    expect(propsOf(addressInput(page.container)).value).toBe('https://example.com/next')
  })

  it('shows the zoom only away from 100%, on a button that resets it and submits nothing', async () => {
    const page = await openApp(appState({}))
    expect(byClass(page.container, 'zoom')).toEqual([])
    await page.act(() => publish(appState({ zoom: 125 })))
    const button = byClass(addressForm(page.container), 'zoom')[0]!
    expect([button.textContent, propsOf(button).type]).toEqual(['125%', 'button'])
    await page.act(() => propsOf(button).onClick(event()))
    expect(resetZoom).toHaveBeenCalledTimes(1)
  })

  it('Enter on the shown address of a local file loads that file again', async () => {
    const url = 'file:///tmp/notes/plan%20%231.html'
    const page = await openApp(appState({ tabs: [tab({ url })] }))
    expect(propsOf(addressInput(page.container)).value).toBe('/tmp/notes/plan #1.html')
    await page.act(() => propsOf(addressForm(page.container)).onSubmit(event()))
    expect(navigate).toHaveBeenCalledWith('t1', url)
  })

  it.each(['home', 'devices'])('is empty over the hidden tab while %s is open, and opens a new tab', async (cover) => {
    const history = { back: true, forward: true }
    const page = await openApp(appState({ [cover]: true, history }))
    const off = () => ['Back', 'Forward', 'Reload'].map((name) => propsOf(findAll(page.container, (n) => n.getAttribute('aria-label') === name)[0]!).disabled)
    expect([propsOf(addressInput(page.container)).value, ...off()]).toEqual(['', true, true, true])
    await page.act(() => propsOf(addressInput(page.container)).onChange(type('example.org')))
    await page.act(() => propsOf(addressForm(page.container)).onSubmit(event()))
    expect(open).toHaveBeenCalledWith('example.org', 'personal', 'personal-main', false)
    expect(navigate).not.toHaveBeenCalled()
    await page.act(() => publish(appState({ history })))
    expect([propsOf(addressInput(page.container)).value, ...off()]).toEqual(['https://example.com/', false, false, false])
  })
})

it('switches to a tab with Enter on its row, and not with Enter on a button in the row', async () => {
  const page = await openApp(appState({}))
  const row = byClass(page.container, 'tab')[0]!
  const press = (target: FakeNode) => page.act(() => propsOf(row).onKeyDown(event({ key: 'Enter', target, currentTarget: row })))
  await press(byClass(row, 'close')[0]!)
  expect(activate).not.toHaveBeenCalled()
  await press(row)
  expect(activate).toHaveBeenCalledWith('t1')
})

it('keeps a list of downloads that came before the first answer', async () => {
  let first!: (list: DownloadEntry[]) => void
  downloads.mockReturnValueOnce(new Promise((done) => (first = done)))
  const page = await openApp(appState({}))
  await page.act(() => publishDownloads([{ id: 1, name: 'a.zip', state: 'running', received: 1, total: 4, by: null, canRetry: false }]))
  await page.act(() => first([]))
  expect(byClass(page.container, 'downloads-button')).toHaveLength(1)
})

describe('the list under the address field', () => {
  const type = (page: Awaited<ReturnType<typeof openApp>>, text: string) =>
    page.act(() => propsOf(addressInput(page.container)).onChange(event({ target: { value: text } })))
  const key = async (page: Awaited<ReturnType<typeof openApp>>, key: string, extra: object = {}) => {
    const pressed = event({ key, shiftKey: false, metaKey: false, currentTarget: { select() {} }, preventDefault: vi.fn(), ...extra })
    await page.act(() => propsOf(addressInput(page.container)).onKeyDown(pressed))
    return pressed
  }
  /** What the list window shows now: the labels, with the marked one in brackets. */
  const listed = (): string[] => {
    const [rows, selected] = (showSuggestions.mock.lastCall ?? [[], 0]) as [SuggestionRow[], number]
    return hideSuggestions.mock.invocationCallOrder.at(-1)! > (showSuggestions.mock.invocationCallOrder.at(-1) ?? 0)
      ? []
      : rows.map((row, index) => (index === selected ? `[${row.label}]` : row.label))
  }
  /** The id the list window got for the line with this label. */
  const idOf = (label: string) => (showSuggestions.mock.lastCall![0] as SuggestionRow[]).find((row) => row.label === label)!.id
  const docsTabs = [
    tab({ title: 'Docs home' }),
    tab({ id: 't2', title: 'Docs search', url: 'https://docs.example/search' }),
    tab({ id: 'w', title: 'Docs at work', profileId: 'work' }),
    tab({ id: 'src', title: 'Docs source', url: 'view-source:https://docs.example/search' })
  ]
  /** An agent opens a matching tab behind, which comes before the bookmarks. */
  const agentTab = tab({ id: 't3', title: 'Docs of the agent', url: 'https://docs.example/agent', owner: 'bot' })
  const openWithMatches = async () => {
    suggest.mockResolvedValue({
      bookmarks: [{ title: 'Docs guide', url: 'https://docs.example/guide', folder: [] }],
      history: [{ title: 'Docs changelog', url: 'https://docs.example/changes', profileId: 'personal' }]
    })
    return openApp(appState({ tabs: docsTabs }))
  }

  it('lists what Enter does first, then tabs of the space but not this one, bookmarks and visited pages', async () => {
    const page = await openWithMatches()
    await type(page, 'docs')
    expect(listed()).toEqual(['[Search for "docs"]', 'Docs search', 'Docs guide', 'Docs changelog'])
  })

  it('leaves Enter on the first line to the form, so a bang stays what it was', async () => {
    const page = await openWithMatches()
    await type(page, '!gh docs')
    expect(listed()[0]).toBe('[Search for "!gh docs"]')
    expect((await key(page, 'Enter')).preventDefault).not.toHaveBeenCalled()
    await page.act(() => propsOf(addressForm(page.container)).onSubmit(event()))
    expect(navigate).toHaveBeenCalledWith('t1', '!gh docs')
  })

  it('moves with the arrows, round both ends, and Enter switches to the marked tab', async () => {
    const page = await openWithMatches()
    await type(page, 'docs')
    await key(page, 'ArrowUp')
    expect(listed()[3]).toBe('[Docs changelog]')
    await key(page, 'ArrowDown')
    await key(page, 'ArrowDown')
    await key(page, 'Enter')
    expect(activate).toHaveBeenCalledWith('t2')
    expect(navigate).not.toHaveBeenCalled()
    expect(listed()).toEqual([])
  })

  it('opens a marked page in this tab, and Cmd+click in a new one', async () => {
    const page = await openWithMatches()
    await type(page, 'docs')
    await key(page, 'ArrowDown')
    await key(page, 'ArrowDown')
    await key(page, 'Enter')
    expect(navigate).toHaveBeenCalledWith('t1', 'https://docs.example/guide')
    expect(propsOf(addressInput(page.container)).value).toBe('https://docs.example/guide')
    await type(page, 'docs')
    await page.act(() => fromList({ type: 'pick', id: idOf('Docs changelog'), newTab: true }))
    expect(open).toHaveBeenCalledWith('https://docs.example/changes', 'personal', 'personal-main', false, true)
    expect(navigate).toHaveBeenCalledTimes(1)
    // The page stays, so its address comes back.
    expect(propsOf(addressInput(page.container)).value).toBe('https://example.com/')
  })

  it('drops the answer for text that is not in the field anymore', async () => {
    const page = await openWithMatches()
    let late!: (matches: PaletteMatches) => void
    suggest.mockReturnValueOnce(new Promise((done) => (late = done)))
    await type(page, 'doc')
    await type(page, 'docs')
    await page.act(() => late({ bookmarks: [], history: [{ title: 'Docs of old', url: 'https://old.example/', profileId: 'personal' }] }))
    expect(listed()).toEqual(['[Search for "docs"]', 'Docs search', 'Docs guide', 'Docs changelog'])
  })

  it('opens a marked line in a new tab in front on Cmd+Enter', async () => {
    const page = await openWithMatches()
    await type(page, 'docs')
    await key(page, 'ArrowUp')
    await key(page, 'Enter', { metaKey: true })
    expect(open).toHaveBeenCalledWith('https://docs.example/changes', 'personal', 'personal-main', false, false)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('takes the mark of the pointer, and Shift+Enter still searches Google for the typed text', async () => {
    const page = await openWithMatches()
    await type(page, 'docs')
    await page.act(() => fromList({ type: 'hover', id: idOf('Docs guide') }))
    expect(listed()[2]).toBe('[Docs guide]')
    await key(page, 'Enter', { shiftKey: true })
    expect(navigate).toHaveBeenCalledWith('t1', 'https://www.google.com/search?q=docs')
  })

  it('keeps the mark on its line when a tab opens above it, so Enter opens what is marked', async () => {
    const page = await openWithMatches()
    await type(page, 'docs')
    await key(page, 'ArrowDown')
    await key(page, 'ArrowDown')
    await page.act(() => publish(appState({ tabs: [...docsTabs, agentTab] })))
    expect(listed()).toEqual(['Search for "docs"', 'Docs search', 'Docs of the agent', '[Docs guide]', 'Docs changelog'])
    await key(page, 'Enter')
    expect(navigate).toHaveBeenCalledWith('t1', 'https://docs.example/guide')
    expect(activate).not.toHaveBeenCalled()
  })

  it('keeps the mark on its line when a late answer moves it up', async () => {
    const page = await openWithMatches()
    await type(page, 'doc')
    let answer!: (matches: PaletteMatches) => void
    suggest.mockReturnValue(new Promise((done) => (answer = done)))
    await type(page, 'docs')
    await key(page, 'ArrowUp')
    const visits = ['changelog', 'faq'].map((name) => ({ title: `Docs ${name}`, url: `https://docs.example/${name === 'faq' ? 'faq' : 'changes'}`, profileId: 'personal' }))
    await page.act(() => answer({ bookmarks: [], history: visits }))
    expect(listed()).toEqual(['Search for "docs"', 'Docs search', '[Docs changelog]', 'Docs faq'])
  })

  it('gives the mark back to the typed text when the marked line goes, and keeps it there', async () => {
    const page = await openWithMatches()
    await type(page, 'docs')
    await key(page, 'ArrowDown')
    const gone = idOf('Docs search')
    await page.act(() => publish(appState({ tabs: [docsTabs[0]!] })))
    expect(listed()[0]).toBe('[Search for "docs"]')
    expect((await key(page, 'Enter')).preventDefault).not.toHaveBeenCalled()
    await page.act(() => publish(appState({ tabs: docsTabs })))
    expect(listed()[0]).toBe('[Search for "docs"]')
    await page.act(() => publish(appState({ tabs: [docsTabs[0]!] })))
    await page.act(() => fromList({ type: 'hover', id: gone }))
    await page.act(() => fromList({ type: 'pick', id: gone, newTab: false }))
    expect(activate).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('opens the line that was clicked, also after the rows moved under the pointer', async () => {
    const page = await openWithMatches()
    await type(page, 'docs')
    const clicked = idOf('Docs guide')
    await page.act(() => publish(appState({ tabs: [...docsTabs, agentTab] })))
    await page.act(() => fromList({ type: 'pick', id: clicked, newTab: false }))
    expect(navigate).toHaveBeenCalledWith('t1', 'https://docs.example/guide')
    expect(activate).not.toHaveBeenCalled()
  })

  it('Esc closes the list, and Esc again puts the address back', async () => {
    const page = await openWithMatches()
    await type(page, 'docs')
    await key(page, 'Escape')
    expect(listed()).toEqual([])
    expect(propsOf(addressInput(page.container)).value).toBe('docs')
    await key(page, 'Escape')
    expect(propsOf(addressInput(page.container)).value).toBe('https://example.com/')
  })

  it.each([
    ['the field loses the keyboard', (page: Awaited<ReturnType<typeof openApp>>) => page.act(() => propsOf(addressInput(page.container)).onBlur(event()))],
    ['main closes it', (page: Awaited<ReturnType<typeof openApp>>) => page.act(() => fromList({ type: 'closed' }))],
    ['another tab comes to the front', (page: Awaited<ReturnType<typeof openApp>>) => page.act(() => publish(appState({ activeTabId: 't2', tabs: [tab({ id: 't2' })] })))]
  ])('closes when %s', async (_name, close) => {
    const page = await openWithMatches()
    await type(page, 'docs')
    expect(listed()).not.toEqual([])
    await close(page)
    expect(listed()).toEqual([])
  })

  it('is closed for an address that snowy does not open, so Enter cannot open something else', async () => {
    const page = await openWithMatches()
    await type(page, 'javascript:docs')
    expect(listed()).toEqual([])
  })

  it('is under the search field of Home too, where a line opens a new tab', async () => {
    suggest.mockResolvedValue({ bookmarks: [{ title: 'Docs guide', url: 'https://docs.example/guide', folder: [] }], history: [] })
    const page = await openApp(appState({ home: true }))
    const field = () => findAll(byClass(page.container, 'home-search')[0]!, (n) => n.nodeName === 'INPUT')[0]!
    await page.act(() => propsOf(field()).onChange(event({ target: { value: 'docs' } })))
    const rows = () => findAll(byClass(page.container, 'home-search')[0]!, (n) => n.nodeName === 'LI')
    expect(rows().map((row) => row.textContent)).toEqual(['Search for "docs"Search', 'Docs guideBookmark'])
    await page.act(() => propsOf(rows()[1]!).onClick(event({ metaKey: false })))
    expect(open).toHaveBeenCalledWith('https://docs.example/guide', 'personal', 'personal-main', false, false)
    await page.act(() => propsOf(rows()[1]!).onClick(event({ metaKey: true })))
    expect(open).toHaveBeenLastCalledWith('https://docs.example/guide', 'personal', 'personal-main', false, true)
    await page.act(() => propsOf(field()).onBlur(event()))
    expect(rows()).toEqual([])
  })
})

it('shows the downloads button only when there is a download, and the menu opens the list', async () => {
  const page = await openApp(appState({}))
  expect(byClass(page.container, 'downloads-button')).toEqual([])
  const entry = { id: 1, name: 'a.zip', state: 'running' as const, received: 1, total: 4, by: null, canRetry: false }
  await page.act(() => publishDownloads([entry]))
  expect(byClass(page.container, 'downloads-button')).toHaveLength(1)
  expect(byClass(page.container, 'downloads')).toEqual([])
  await page.act(() => showDownloads())
  expect(byClass(page.container, 'download')).toHaveLength(1)
  // Closing Devices when it is not open would take the keyboard back to the page.
  expect(setDevices).not.toHaveBeenCalled()
  await page.act(() => propsOf(byClass(page.container, 'downloads-button')[0]!).onClick())
  expect(byClass(page.container, 'downloads')).toEqual([])
  await page.act(() => publish(appState({ devices: true })))
  await page.act(() => showDownloads())
  expect(setDevices).toHaveBeenCalledWith(false)
})

describe('opening in a new tab', () => {
  const site = appState({ tabs: [tab({ groupId: 'g2' })] })
  const labelled = (root: FakeNode, label: string) => findAll(root, (n) => n.getAttribute('aria-label') === label)[0]!
  /** A real click says for each key whether it is held. */
  const pointer = (held: object) => event({ metaKey: false, shiftKey: false, ...held })

  it.each([
    ['Cmd+Enter', false, 'tide tables'],
    ['Cmd+Shift+Enter', true, 'https://www.google.com/search?q=tide%20tables']
  ])('%s in the address field leaves the tab on its page', async (_keys, shiftKey, input) => {
    const open = vi.fn()
    const page = await openApp(site)
    Object.assign(window.snowy, { open })
    await page.act(() => propsOf(addressInput(page.container)).onChange(event({ target: { value: 'tide tables' } })))
    await page.act(() => propsOf(addressInput(page.container)).onKeyDown(event({ key: 'Enter', metaKey: true, shiftKey })))
    expect(open.mock.calls).toEqual([[input, 'personal', 'g2', false]])
    expect(navigate).not.toHaveBeenCalled()
  })

  it.each([
    ['a click', 'onClick', {}, [false]],
    ['Cmd+click', 'onClick', { metaKey: true }, [true]],
    ['Cmd+Shift+click', 'onClick', { metaKey: true, shiftKey: true }, [false]],
    ['a middle click', 'onAuxClick', { button: 1 }, [true]],
    ['a right click', 'onAuxClick', { button: 2 }, []]
  ])('on the new tab button, %s asks for the tab behind or not', async (_how, handler, init, behind) => {
    const open = vi.fn()
    const page = await openApp(appState({}))
    Object.assign(window.snowy, { open })
    await page.act(() => propsOf(labelled(page.container, 'New tab in Personal'))[handler](pointer(init)))
    expect(open.mock.calls.map((call) => call[4])).toEqual(behind)
  })

  it('Cmd+click on a bookmark asks for the tab behind', async () => {
    const open = vi.fn()
    const page = await openApp(appState({}))
    const bookmarks = [{ title: 'Docs', url: 'https://docs.example/', folder: [] }]
    Object.assign(window.snowy, { open, bookmarksList: async () => bookmarks, onBookmarks: () => () => undefined })
    await page.act(() => propsOf(labelled(page.container, 'Bookmarks')).onClick(event()))
    await page.act(() => propsOf(byText(page.container, 'button', 'Docs')).onClick(pointer({ metaKey: true })))
    expect(open.mock.calls).toEqual([['https://docs.example/', 'personal', 'personal-main', false, true]])
  })
})

it('keeps a half-typed answer while the user looks at a tab', async () => {
  const home = appState({ home: true, questions: [{ id: 'q1', client: 'bot', text: 'Which?', options: [], askedAt: 0 }] })
  const page = await openApp(home)
  const field = () => findAll(byClass(page.container, 'question')[0]!, (n) => n.nodeName === 'INPUT')[0]!
  await page.act(() => propsOf(field()).onChange(event({ target: { value: 'the first' } })))
  await page.act(() => publish({ ...home, home: false }))
  await page.act(() => publish(home))
  expect(propsOf(field()).value).toBe('the first')
})

describe('the current space', () => {
  it('with no tab open, is the one main reports and not the first', async () => {
    const reopen = vi.fn()
    const profiles = [{ id: 'personal', name: 'Personal' }, { id: 'work', name: 'Work' }]
    const page = await openApp(appState({ tabs: [], activeTabId: null, activeProfileId: 'work', closedCount: { work: 2 }, profiles }))
    Object.assign(window.snowy, { reopen })
    await page.act(() => propsOf(byText(page.container, 'button', 'Reopen')).onClick(event()))
    expect(reopen).toHaveBeenCalledWith('work', 5)
  })
})

describe('tab icon', () => {
  const icons = (root: FakeNode) => findAll(byClass(root, 'tab')[0]!, (n) => n.nodeName === 'IMG')

  it('gives way to the globe when it does not load, until the tab has another one', async () => {
    const page = await openApp(appState({ tabs: [tab({ favicon: 'http://localhost:3000/favicon.ico' })] }))
    await page.act(() => propsOf(icons(page.container)[0]!).onError(event()))
    expect(icons(page.container)).toHaveLength(0)
    await page.act(() => publish(appState({ tabs: [tab({ favicon: 'https://example.com/icon.png' })] })))
    expect(icons(page.container)).toHaveLength(1)
  })
})

describe('sidebar', () => {
  const button = (root: FakeNode, label: string) => findAll(root, (n) => n.getAttribute('aria-label') === label)[0]
  const resumes = (root: FakeNode) => findAll(root, (n) => n.nodeName === 'BUTTON' && n.textContent === 'Resume')
  const questions = [{ id: 'q1', client: 'bot', text: 'Which one?', options: [], askedAt: 0 }]

  it('shown, has the hide button, and the toolbar adds nothing', async () => {
    const page = await openApp(appState({ agentsStopped: true, questions }))
    await page.act(() => propsOf(button(page.container, 'Hide sidebar')).onClick(event()))
    expect(setSidebar).toHaveBeenCalledWith(false)
    expect(button(page.container, 'Show sidebar')).toBeUndefined()
    expect(resumes(byClass(page.container, 'toolbar')[0]!)).toHaveLength(0)
  })

  it('hidden, the toolbar shows it again, counts the questions and resumes the agents', async () => {
    const page = await openApp(appState({ sidebar: false, agentsStopped: true, questions }))
    expect(byClass(page.container, 'app')[0]!.getAttribute('class')).toBe('app no-sidebar')
    const toolbar = byClass(page.container, 'toolbar')[0]!
    const show = button(toolbar, 'Show sidebar')!
    expect(show.textContent).toBe('1')
    await page.act(() => propsOf(show).onClick(event()))
    expect(setSidebar).toHaveBeenCalledWith(true)
    await page.act(() => propsOf(resumes(toolbar)[0]!).onClick(event()))
    expect(resumeAgents).toHaveBeenCalled()
  })

  it.each([
    ['a field in it', 'sidebar', 1],
    ['the address field', 'address', 0]
  ])('hiding with the keyboard in %s gives the page the keyboard only for the sidebar', async (_name, where, calls) => {
    const page = await openApp(appState({}))
    findAll(byClass(page.container, where)[0]!, (n) => n.nodeName === 'INPUT' || n.nodeName === 'BUTTON')[0]!.focus()
    await page.act(() => publish(appState({ sidebar: false })))
    expect(focusPage).toHaveBeenCalledTimes(calls)
  })
})

it('shows the History view when main asks for it', async () => {
  const page = await openApp(appState({}))
  Object.assign(window.snowy, { historyList: async () => ({ visits: [], more: false }), onHistory: () => () => undefined })
  await page.act(() => publish(appState({ historyAsked: 1 })))
  expect(page.container.textContent).toContain('No history in this space.')
})

describe('toolbar buttons', () => {
  it('Point is off while the Devices panel covers the page', async () => {
    const page = await openApp(appState({ devices: true }))
    expect(propsOf(byText(page.container, 'button', 'Point')).disabled).toBe(true)
  })

  it.each([
    ['agent', 'Take over'],
    ['user', 'Hand back']
  ] as const)('with %s in control, shows %s', async (control, label) => {
    const toggleTakeover = vi.fn()
    const page = await openApp(appState({ control }))
    Object.assign(window.snowy, { toggleTakeover })
    await page.act(() => propsOf(byText(page.container, 'button', label)).onClick(event()))
    expect(toggleTakeover).toHaveBeenCalled()
  })

  it('has no take over button with no agent on the tab', async () => {
    const page = await openApp(appState({}))
    expect(page.container.textContent).not.toContain('Take over')
  })

  // A narrow window hides `.label`, so the name and the tooltip must not come from it.
  it('keeps the name and tooltip of each button whose words a narrow window hides', async () => {
    const page = await openApp(appState({ control: 'user', closedCount: { personal: 3 } }))
    const buttons = findAll(page.container, (n) => (n.getAttribute('class') ?? '').split(' ').includes('reopen'))
    expect(buttons.map((b) => [byClass(b, 'label')[0]?.textContent, b.getAttribute('aria-label'), !!b.getAttribute('title')])).toEqual([
      ['Point', 'Point', true],
      ['Hand back', 'Hand back', true],
      ['Record', 'Record tab', true],
      ['Reopen', 'Reopen 3', true]
    ])
  })

  it('Record is off for a sleeping tab, which has no page to record', async () => {
    const page = await openApp(appState({ home: true, tabs: [tab({ sleeping: true })] }))
    expect(propsOf(byClass(page.container, 'record')[0]!).disabled).toBe(true)
  })
})

describe('back, forward, reload and stop', () => {
  const button = (root: FakeNode, label: string) => findAll(root, (n) => n.getAttribute('aria-label') === label)[0]
  const back = vi.fn()
  const reload = vi.fn()
  const stop = vi.fn()
  const historyMenu = vi.fn()
  const loading = appState({ tabs: [tab({ loading: true })] })
  async function open(state: AppState) {
    const page = await openApp(state)
    Object.assign(window.snowy, { back, reload, stop, historyMenu })
    return page
  }

  it('turns Back and Forward off when there is no page that way', async () => {
    const page = await open(appState({ history: { back: true, forward: false } }))
    expect(propsOf(button(page.container, 'Back')).disabled).toBe(false)
    expect(propsOf(button(page.container, 'Forward')).disabled).toBe(true)
  })

  it('has Stop in the place of Reload while the page loads, and a spinner on its tab', async () => {
    const page = await open(loading)
    expect(button(page.container, 'Loading')).toBeDefined()
    await page.act(() => propsOf(button(page.container, 'Stop')).onClick(event()))
    expect(stop).toHaveBeenCalledWith('t1')
    await page.act(() => publish(appState({})))
    expect(button(page.container, 'Loading')).toBeUndefined()
    await page.act(() => propsOf(button(page.container, 'Reload')).onClick(event()))
    expect(reload).toHaveBeenCalledWith('t1')
  })

  it('stays Reload while Home covers the page', async () => {
    const page = await open({ ...loading, home: true })
    expect(button(page.container, 'Stop')).toBeUndefined()
  })

  it('shows the address of the page again after a typed address was stopped', async () => {
    const page = await open(appState({}))
    await page.act(() => propsOf(addressInput(page.container)).onChange(event({ target: { value: 'slow.example' } })))
    await page.act(() => propsOf(addressForm(page.container)).onSubmit(event()))
    await page.act(() => publish(loading))
    expect(propsOf(addressInput(page.container)).value).toBe('slow.example')
    await page.act(() => publish(appState({})))
    expect(propsOf(addressInput(page.container)).value).toBe('https://example.com/')
  })

  it.each([
    ['a Ctrl+click', true],
    ['a right-click during a press', false]
  ])('opens one menu for %s', async (_name, ctrlKey) => {
    const page = await open(appState({ history: { back: true, forward: true } }))
    const props = () => propsOf(button(page.container, 'Back'))
    vi.useFakeTimers()
    props().onPointerDown(event({ button: 0, ctrlKey }))
    props().onContextMenu(event())
    vi.advanceTimersByTime(1000)
    vi.useRealTimers()
    expect(historyMenu).toHaveBeenCalledOnce()
  })

  it('opens the history on a right-click or a long press, and a long press goes no page back', async () => {
    const page = await open(appState({ history: { back: true, forward: true } }))
    const props = () => propsOf(button(page.container, 'Back'))
    await page.act(() => props().onContextMenu(event()))
    expect(historyMenu).toHaveBeenCalledWith('t1', true)
    historyMenu.mockClear()
    vi.useFakeTimers()
    props().onPointerDown(event({ button: 0 }))
    vi.advanceTimersByTime(499)
    props().onPointerUp(event())
    vi.advanceTimersByTime(1000)
    expect(historyMenu).not.toHaveBeenCalled()
    props().onPointerDown(event({ button: 0 }))
    vi.advanceTimersByTime(500)
    vi.useRealTimers()
    props().onPointerUp(event())
    props().onClick(event({ detail: 1 }))
    expect(historyMenu).toHaveBeenCalledOnce()
    expect(back).not.toHaveBeenCalled()
    // Enter or Space on the button still works after it.
    props().onClick(event({ detail: 0 }))
    expect(back).toHaveBeenCalledWith('t1')
  })
})

describe('bookmark star', () => {
  const star = (root: FakeNode) => byClass(root, 'star')[0]!

  it('shows whether the page is bookmarked, and toggles it', async () => {
    const toggleBookmark = vi.fn()
    const page = await openApp(appState({ bookmarked: false }))
    Object.assign(window.snowy, { toggleBookmark })
    expect(star(page.container).getAttribute('aria-pressed')).toBe('false')
    await page.act(() => propsOf(star(page.container)).onClick(event()))
    expect(toggleBookmark).toHaveBeenCalledOnce()
    await page.act(() => publish(appState({ bookmarked: true })))
    expect(star(page.container).getAttribute('aria-pressed')).toBe('true')
    expect(star(page.container).getAttribute('title')).toBe('Remove bookmark (Cmd+D)')
  })

  it('is off with no page to bookmark', async () => {
    const page = await openApp(appState({ bookmarked: null }))
    expect(propsOf(star(page.container)).disabled).toBe(true)
  })
})

describe('find bar', () => {
  it('takes the place of the address field, shows the count and reads Enter, Shift+Enter and Esc', async () => {
    const page = await openApp(appState({ find: { at: 2, of: 5, opened: 1 } }))
    expect(byClass(page.container, 'find-count')[0]!.textContent).toBe('2 of 5')
    const key = (key: string, shiftKey = false) => page.act(() => propsOf(addressInput(page.container)).onKeyDown(event({ key, shiftKey })))
    await key('Enter')
    await key('Enter', true)
    // On the bar and not on the field, so it also comes from the arrows.
    await page.act(() => propsOf(addressForm(page.container)).onKeyDown(event({ key: 'Escape' })))
    expect(findStep.mock.calls).toEqual([[true], [false]])
    expect(closeFind).toHaveBeenCalledOnce()
    await page.act(() => publish(appState({ find: { at: 0, of: 0, opened: 1 } })))
    expect(byClass(page.container, 'find-count')[0]!.textContent).toBe('No matches')
    await page.act(() => publish(appState({})))
    expect(propsOf(addressInput(page.container)).value).toBe('https://example.com/')
  })
})

describe('the site button', () => {
  const button = (root: FakeNode) => byClass(addressForm(root), 'site').find((n) => n.nodeName === 'BUTTON')

  it('says an http page is not secure, and opens its menu under itself without submitting', async () => {
    const page = await openApp(appState({ connection: 'insecure' }))
    expect(button(page.container)!.textContent).toBe('Not secure')
    expect(button(page.container)!.getAttribute('type')).toBe('button')
    const currentTarget = { getBoundingClientRect: () => ({ left: 90, bottom: 40 }) }
    await page.act(() => propsOf(button(page.container)).onClick(event({ currentTarget })))
    expect(siteMenu).toHaveBeenCalledWith(90, 44)
  })

  it('says nothing about the page while the field holds other text', async () => {
    const page = await openApp(appState({ connection: 'secure' }))
    await page.act(() => propsOf(addressInput(page.container)).onChange(event({ target: { value: 'https://mybank.example' } })))
    expect(button(page.container)).toBeUndefined()
    // Sent, and main has not moved yet, so the field still holds the new text.
    await page.act(() => propsOf(addressForm(page.container)).onSubmit(event()))
    expect(button(page.container)).toBeUndefined()
    await page.act(() => publish(appState({ connection: 'secure', tabs: [tab({ url: 'https://mybank.example/' })] })))
    expect(propsOf(button(page.container)!)['aria-label']).toBe('Connection is secure')
  })

  it('is not there for a page with no connection', async () => {
    const page = await openApp(appState({}))
    expect(button(page.container)).toBeUndefined()
  })
})

describe('pinned tabs', () => {
  const pins = [
    tab({ id: 'p1', title: 'Mail', pinned: true, favicon: 'https://mail.example/i.png', sleeping: true }),
    tab({ id: 'p2', title: '', url: 'https://docs.example/', pinned: true, audible: true })
  ]
  const open = () => openApp(appState({ tabs: [...pins, tab({ id: 't1', title: 'Loose' })] }))
  const buttons = (root: FakeNode) => byClass(root, 'pin')

  it('stand as named icons above the groups, and not in the list', async () => {
    const page = await open()
    expect(buttons(page.container).map((node) => [node.getAttribute('aria-label'), node.getAttribute('title')])).toEqual([
      ['Mail', 'Mail'],
      ['https://docs.example/', 'https://docs.example/']
    ])
    expect(byClass(page.container, 'tab').map((node) => node.textContent)).toEqual(['Loose'])
    const tree = byClass(page.container, 'tree')[0]!
    const order = findAll(tree, (n) => ['pins', 'group'].includes(n.getAttribute('class') ?? ''))
    expect(order.map((node) => node.getAttribute('class'))).toEqual(['pins', 'group'])
  })

  it('leave no heading over a group that holds only them, but Main keeps its own', async () => {
    const groups = ['main', 'done', 'new'].map((id) => ({ id: `personal-${id}`, profileId: 'personal', name: id }))
    const tabs = ['personal-main', 'personal-done'].map((groupId) => tab({ id: groupId, groupId, pinned: true }))
    const page = await openApp(appState({ groups, tabs }))
    expect(byClass(page.container, 'group-name').map((node) => node.textContent)).toEqual(['main', 'new'])
  })

  it('keep the icon of a sleeping tab, and fall back to the globe when it does not load', async () => {
    const page = await open()
    const images = () => findAll(buttons(page.container)[0]!, (n) => n.nodeName === 'IMG')
    expect(images()).toHaveLength(1)
    await page.act(() => propsOf(images()[0]!).onError(event()))
    expect(images()).toHaveLength(0)
    expect(findAll(buttons(page.container)[0]!, (n) => n.nodeName === 'SVG')).toHaveLength(1)
  })

  it('show a spinner while the page of a pinned tab loads', async () => {
    const page = await openApp(appState({ tabs: [tab({ pinned: true, loading: true })] }))
    expect(byClass(buttons(page.container)[0]!, 'spin')).toHaveLength(1)
  })

  it('activate on click, open the tab menu on right-click, and mute from the corner', async () => {
    const page = await open()
    const [activate, tabMenu, setTabMuted] = [vi.fn(), vi.fn(), vi.fn()]
    Object.assign(window.snowy, { activate, tabMenu, setTabMuted })
    await page.act(() => propsOf(buttons(page.container)[0]!).onClick(event()))
    await page.act(() => propsOf(buttons(page.container)[1]!).onContextMenu(event()))
    await page.act(() => propsOf(byClass(page.container, 'pin-sound')[0]!).onClick(event()))
    expect([activate.mock.calls, tabMenu.mock.calls, setTabMuted.mock.calls]).toEqual([[['p1']], [['p2']], [['p2', true]]])
  })

  it('drag left or right of another icon', async () => {
    const page = await open()
    const slot = (n: number) => byClass(page.container, 'pin-slot')[n]!
    const drag = (x: number) =>
      event({
        clientX: x,
        currentTarget: { getBoundingClientRect: () => ({ left: 100, width: 40, top: 0, height: 34 }) },
        dataTransfer: { setData: vi.fn() }
      })
    await page.act(() => propsOf(slot(1)).onDragStart(drag(0)))
    await page.act(() => propsOf(slot(0)).onDragOver(drag(105)))
    expect(propsOf(slot(0)).className).toBe('pin-slot above')
    await page.act(() => propsOf(slot(0)).onDrop(drag(105)))
    expect(moveTab).toHaveBeenLastCalledWith('p2', 'p1')
    await page.act(() => propsOf(slot(0)).onDragStart(drag(0)))
    await page.act(() => propsOf(slot(1)).onDragOver(drag(135)))
    await page.act(() => propsOf(slot(1)).onDrop(drag(135)))
    expect(moveTab).toHaveBeenLastCalledWith('p1', null)
  })
})

describe('dragging a tab', () => {
  const groups = [
    { id: 'personal-main', profileId: 'personal', name: 'Main' },
    { id: 'g2', profileId: 'personal', name: 'Agent: bot' }
  ]
  const tabs = [...['a', 'b', 'c'].map((id) => tab({ id, title: id })), tab({ id: 'x', title: 'x', groupId: 'g2' })]
  const drag = (y = 0) =>
    event({
      clientY: y,
      currentTarget: { getBoundingClientRect: () => ({ top: 100, height: 30 }) },
      dataTransfer: { setData: vi.fn() },
      preventDefault: vi.fn()
    })
  async function open() {
    const page = await openApp(appState({ groups, tabs }))
    const slot = (id: string) => byClass(page.container, 'tab-slot').find((node) => node.textContent.includes(id))!
    const run = async (id: string, name: string, e = drag()) => {
      await page.act(() => propsOf(slot(id))[name](e))
      return e
    }
    return { slot, run }
  }

  it('drops above or below the tab under the pointer, and shows the place with a line', async () => {
    const { slot, run } = await open()
    await run('a', 'onDragStart')
    await run('b', 'onDragOver', drag(120))
    expect(propsOf(slot('b')).className).toBe('tab-slot below')
    await run('b', 'onDrop')
    expect(moveTab).toHaveBeenLastCalledWith('a', 'c')
    await run('c', 'onDragStart')
    await run('a', 'onDragOver', drag(105))
    expect(propsOf(slot('a')).className).toBe('tab-slot above')
    await run('a', 'onDrop')
    expect(moveTab).toHaveBeenLastCalledWith('c', 'a')
    await run('a', 'onDragStart')
    await run('c', 'onDragOver', drag(120))
    await run('c', 'onDrop')
    expect(moveTab).toHaveBeenLastCalledWith('a', null)
    expect(propsOf(slot('c')).className).toBe('tab-slot')
  })

  it('takes no tab of another group, and gives a web page no title and no address', async () => {
    const { run } = await open()
    const start = await run('a', 'onDragStart')
    expect(start.dataTransfer.setData.mock.calls).toEqual([['application/x-snowy-tab', '']])
    const over = await run('x', 'onDragOver', drag(105))
    expect(over.preventDefault).not.toHaveBeenCalled()
    await run('x', 'onDrop')
    expect(moveTab).not.toHaveBeenCalled()
  })
})

describe('the mouse on the tab list', () => {
  const press = (button: number) => event({ button, preventDefault: vi.fn() })

  it('closes a tab with a middle click, and with no other button', async () => {
    const page = await openApp(appState({}))
    const row = byClass(page.container, 'tab')[0]!
    await page.act(() => propsOf(row).onAuxClick(press(2)))
    expect(close).not.toHaveBeenCalled()
    await page.act(() => propsOf(row).onAuxClick(press(1)))
    expect(close).toHaveBeenCalledWith('t1')
  })

  it('stops autoscroll for the middle button only', async () => {
    const page = await openApp(appState({}))
    const list = byClass(page.container, 'tree')[0]!
    const middle = press(1)
    const left = press(0)
    await page.act(() => propsOf(list).onMouseDown(middle))
    await page.act(() => propsOf(list).onMouseDown(left))
    expect(middle.preventDefault).toHaveBeenCalledOnce()
    expect(left.preventDefault).not.toHaveBeenCalled()
  })

  it('opens a tab in the space in front with a double click on the empty part only', async () => {
    const profiles = [{ id: 'personal', name: 'Personal' }, { id: 'work', name: 'Work' }]
    const groups = profiles.map(({ id }) => ({ id: `${id}-main`, profileId: id, name: 'Main' }))
    const page = await openApp(appState({ profiles, groups, activeProfileId: 'work' }))
    const list = byClass(page.container, 'tree')[0]!
    await page.act(() => propsOf(list).onDoubleClick(event({ target: {}, currentTarget: list })))
    expect(open).not.toHaveBeenCalled()
    await page.act(() => propsOf(list).onDoubleClick(event({ target: list, currentTarget: list })))
    expect(open).toHaveBeenCalledWith(NEW_TAB_URL, 'work', 'work-main', false)
  })
})
