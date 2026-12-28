/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppState } from '../shared/types'
import { NEW_TAB_URL } from '../shared/url'
import type { ServerDeps } from './agent/server'
import { FakeDownload, resetFake, type FakeElectron } from './fake-electron'

/** Runs the real main process on a fake Electron, with a stand-in for the agent server. */
const fake = vi.hoisted(() => ({}) as FakeElectron)
const server = vi.hoisted(() => ({
  deps: null as any,
  agents: [] as any[],
  mentions: [] as any[],
  questions: [] as any[],
  activity: [] as any[],
  /** Tab id to the agents that may use it. */
  shared: new Map<string, string[]>(),
  /** The tabs the user took over. */
  taken: new Set<string>(),
  closed: [] as string[],
  deviceStops: 0,
  /** Spaces whose agent access was cut. */
  dropped: [] as string[],
  dropFails: false
}))
/** The ports whose server snowy was told to stop. */
const stopped = vi.hoisted(() => [] as number[])

vi.mock('electron', async () => (await import('./fake-electron')).fakeElectron(fake))
vi.mock('./devices/ipc', () => ({ startDevices: () => ({ stop: () => void server.deviceStops++ }) }))
vi.mock('./local', () => ({
  lookupLocal: async (port: number) => {
    if (port !== 3000) throw new Error('Command failed: /usr/sbin/lsof')
    return { repo: 'shop', branch: 'main' }
  },
  findStoppable: async () => ({ pid: 10, root: '/work/shop' }),
  runProgram: async () => null,
  stopServer: async (_run: unknown, server: { port: number }) => {
    stopped.push(server.port)
    return false
  }
}))
vi.mock('./agent/server', () => ({
  startAgentServer: async (deps: ServerDeps) => {
    server.deps = deps
    return {
      agents: () => server.agents,
      questions: () => server.questions,
      mentions: () => server.mentions,
      recipeRuns: () => [],
      activity: (count?: number) => server.activity.slice(0, count),
      activityTotal: () => server.activity.length,
      sharedWith: (tabId: string) => server.shared.get(tabId) ?? [],
      activeClients: (tabId: string) => (server.taken.has(tabId) ? [] : (server.shared.get(tabId) ?? [])),
      setTaken: (tabId: string, on: boolean) => {
        if (on && !server.shared.has(tabId)) return false
        if (on) server.taken.add(tabId)
        else server.taken.delete(tabId)
        return true
      },
      isTaken: (tabId: string) => server.taken.has(tabId),
      tabClosed: (tabId: string) => void server.closed.push(tabId),
      setPaused: () => undefined,
      dropProfile: (id: string) => {
        server.dropped.push(id)
        if (server.dropFails) throw new Error('disk full')
      },
      stop: () => undefined
    }
  }
}))

const A = 'https://a.com/'
const B = 'https://b.com/'
const saved = (id: string, url: string, profileId = 'personal') => ({
  id,
  profileId,
  groupId: `${profileId}-main`,
  url,
  title: id,
  favicon: null
})

let dir: string
const file = (name: string) => join(dir, name)
const put = (name: string, value: unknown) => writeFileSync(file(name), typeof value === 'string' ? value : JSON.stringify(value))
const putTabs = (...tabs: ReturnType<typeof saved>[]) =>
  put('tabs.json', { version: 1, groups: [], tabs, activeTabId: tabs.at(-1)?.id ?? null })

const settle = async () => {
  for (let n = 0; n < 20; n++) await new Promise((resolve) => setImmediate(resolve))
}
const main = () => fake.windows[0]
const ipc = (channel: string, ...args: unknown[]) => fake.ipc.get(channel)!({ sender: main().webContents }, ...args)
const state = (): AppState => ipc('state')
const viewOn = (url: string) => fake.views.find((view) => view.webContents?.loaded.includes(url))
const host = () => (server.deps as ServerDeps).host
const notices = () => main().webContents.sent.filter(([channel]: [string]) => channel === 'notice')
const menuItem = (menu: string, label: string) =>
  fake.appMenu.find((entry) => entry.label === menu).submenu.find((item: any) => item.label === label)
const agent = (over: object = {}) => ({
  client: 'bot',
  profiles: ['personal'],
  connected: true,
  lastAt: 0,
  stopped: false,
  ...over
})

/** Starts the app on what is in the data folder. Call it again for a restart. */
async function start(beforeLoad = () => {}): Promise<void> {
  if (fake.windows.length) {
    fake.app.emit('before-quit', { preventDefault: () => undefined })
    resetFake(fake, dir)
  }
  vi.resetModules()
  await import('./index')
  beforeLoad()
  // Main reads real files before it makes the window, and on a busy computer that takes longer than `settle`.
  while (!main()) await new Promise((resolve) => setImmediate(resolve))
  await settle()
  main().emit('ready-to-show')
  main().webContents.emit('did-finish-load')
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] })
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'snowy-main-')))
  resetFake(fake, dir)
  Object.assign(server, {
    deps: null, agents: [], mentions: [], questions: [], activity: [], shared: new Map(), taken: new Set(), closed: [], deviceStops: 0, dropped: [], dropFails: false
  })
  put('spaces.json', [
    { id: 'personal', name: 'Personal' },
    { id: 'work', name: 'Work' }
  ])
})
afterEach(async () => {
  fake.app.emit('before-quit', { preventDefault: () => undefined })
  await settle()
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

describe('Home and Devices', () => {
  it('stays on Home when an agent closes the tab the user looked at before', async () => {
    putTabs(saved('a', A))
    await start()
    const id = host().newTab('personal', B, 'bot')!
    ipc('activate', id)
    ipc('home', true)
    host().closeTab(id)
    expect(state().home).toBe(true)
  })

  it('stays on Home when a tab closes or a space is deleted, and the next tab stays asleep', async () => {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('close', 'b')
    ipc('space-delete', 'work')
    await settle()
    expect(state()).toMatchObject({ home: true, tabs: [{ id: 'a', sleeping: true }] })
  })

  it.each([
    ['Home', 'home'],
    ['Devices', 'devices-open']
  ])('loads the active tab when %s closes right after a start', async (_name, channel) => {
    putTabs(saved('a', A))
    await start()
    ipc(channel, true)
    ipc(channel, false)
    expect(viewOn(A)?.visible).toBe(true)
  })

  it('shows the page of an address typed over Home', async () => {
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    ipc('home', true)
    ipc('navigate', 'a', B)
    expect(state().home).toBe(false)
    expect(viewOn(B)?.visible).toBe(true)
  })

  it('ends inspect mode when Devices opens', async () => {
    server.agents = [{ client: 'bot', profiles: ['personal'], stopped: false }]
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    ipc('inspect-toggle')
    await settle()
    expect(state().inspect.phase).toBe('picking')
    ipc('devices-open', true)
    expect(state().inspect.phase).toBe('off')
  })

  it('shows no error when Escape ends inspect mode while it starts', async () => {
    server.agents = [{ client: 'bot', profiles: ['personal'], stopped: false }]
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    const page = viewOn(A)!.webContents
    let fail!: (error: Error) => void
    page.debugger.sendCommand = () => new Promise((_resolve, reject) => (fail = reject))
    ipc('inspect-toggle')
    await settle()
    page.emit('before-input-event', { preventDefault: () => undefined }, { type: 'keyDown', key: 'Escape' })
    fail(new Error('target closed'))
    await settle()
    expect(state().inspect.phase).toBe('off')
    expect(notices()).toEqual([])
  })

  it('neither sends nor points at a tab that Devices covers', async () => {
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    ipc('devices-open', true)
    ipc('inspect-toggle')
    fake.appMenu
      .find((menu) => menu.label === 'File')
      .submenu.find((item: any) => item.label === 'Send Tab to Agent')
      .click()
    await settle()
    expect(notices().map(([, text]: [string, string]) => text)).toEqual(['Open a tab to point at', 'Open a tab to send'])
  })
})

describe('hidden sidebar', () => {
  const menuItem = () => fake.appMenu.find((menu) => menu.label === 'View').submenu[0]

  async function shownTab(): Promise<any> {
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    return viewOn(A)
  }

  it('gives the page the whole width, from the menu item too, until it shows again', async () => {
    const view = await shownTab()
    expect(view.bounds).toEqual({ x: 248, y: 56, width: 1024, height: 736 })
    expect(menuItem().label).toBe('Hide Sidebar')
    menuItem().click()
    expect(view.bounds).toEqual({ x: 8, y: 56, width: 1264, height: 736 })
    expect(state().sidebar).toBe(false)
    expect(menuItem().label).toBe('Show Sidebar')
    ipc('sidebar', true)
    expect(view.bounds.x).toBe(248)
  })

  it('places the pointer overlay over the wider page of an agent tab', async () => {
    await start()
    const id = host().newTab('personal', B, 'bot')!
    ipc('activate', id)
    ipc('sidebar', false)
    expect(fake.windows[1].bounds).toEqual({ x: 8, y: 56, width: 1264, height: 736 })
  })

  it('stays hidden after a restart, and a damaged file shows it', async () => {
    await shownTab()
    ipc('sidebar', false)
    await start()
    expect(state().sidebar).toBe(false)
    put('sidebar.json', '{"cut')
    await start()
    expect(state().sidebar).toBe(true)
  })

  it('takes only a boolean, and only from the window', async () => {
    await shownTab()
    ipc('sidebar', 'no')
    fake.ipc.get('sidebar')!({ sender: {} }, false)
    expect(state().sidebar).toBe(true)
  })

  it('gives the page the keyboard, but not while Home covers it', async () => {
    const page = (await shownTab()).webContents
    const before = page.focused
    ipc('focus-page')
    expect(page.focused).toBe(before + 1)
    ipc('home', true)
    ipc('focus-page')
    expect(page.focused).toBe(before + 1)
  })
})

describe('a page that calls window.close()', () => {
  it('closes its tab, and the sleep timer goes on', async () => {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    ipc('activate', 'b')
    viewOn(A).webContents.close()
    expect(state().tabs.map((tab) => tab.id)).toEqual(['b'])
    expect(() => vi.advanceTimersByTime(30_000)).not.toThrow()
  })
})

describe('the spare start page', () => {
  const pages = () => fake.views.filter((view) => view.webContents?.loaded[0] === NEW_TAB_URL)
  const newTab = () => menuItem('File', 'New Tab').click()
  const front = () => state().tabs.find((tab) => tab.id === state().activeTabId)!

  /** Starts with one tab in front and lets the spare load. */
  async function ready(): Promise<any> {
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    vi.advanceTimersByTime(2000)
    return pages()[0]
  }

  it('loads after a quiet moment, outside the window, and is no tab', async () => {
    putTabs(saved('a', A))
    await start()
    expect(pages()).toHaveLength(0)
    vi.advanceTimersByTime(2000)
    expect(pages()).toHaveLength(1)
    expect(pages()[0].attached).toBeNull()
    expect(state().tabs.map((tab) => tab.id)).toEqual(['a'])
  })

  it('becomes the new tab with its title and icon, and loads nothing again', async () => {
    const view = await ready()
    view.webContents.emit('page-favicon-updated', {}, ['https://icon.test/i.png'])
    newTab()
    expect(pages()).toEqual([view])
    expect(view.webContents.loaded).toEqual([NEW_TAB_URL])
    expect(view.visible).toBe(true)
    expect(view.webContents.focused).toBe(1)
    expect(front()).toMatchObject({ title: 'page', favicon: 'https://icon.test/i.png', owner: null })
  })

  it('that has shown nothing yet is no visited page, and keeps an address typed over it', async () => {
    const view = await ready()
    view.webContents.loaded = []
    newTab()
    ipc('navigate', front().id, B)
    expect(front().url).toBe(B)
    fake.app.emit('before-quit', { preventDefault: () => undefined })
    expect(existsSync(file('history.json')) ? readFileSync(file('history.json'), 'utf8') : '').not.toContain(NEW_TAB_URL)
  })

  it('works like any tab after that, and a new spare follows', async () => {
    const view = await ready()
    newTab()
    view.webContents.emit('page-title-updated', {}, 'later', true)
    expect(front().title).toBe('later')
    vi.advanceTimersByTime(2000)
    expect(pages()).toHaveLength(2)
    ipc('close', front().id)
    expect(view.webContents).toBeUndefined()
    expect(pages()).toHaveLength(1)
  })

  it('is not used for an agent, for another address or in another space', async () => {
    const view = await ready()
    host().newTab('personal', NEW_TAB_URL, 'bot')
    host().newTab('work', B, 'bot')
    expect(view.attached).toBeNull()
    ipc('open', NEW_TAB_URL, 'work', 'work-main', false)
    expect(view.attached).toBeNull()
    vi.advanceTimersByTime(2000)
    expect(view.webContents).toBeUndefined()
  })

  it.each([
    ['its load fails', (wc: any) => wc.emit('did-fail-load', {}, -106, 'ERR_INTERNET_DISCONNECTED', NEW_TAB_URL, true)],
    ['the site answers with an error', (wc: any) => wc.emit('did-navigate', {}, NEW_TAB_URL, 503)],
    ['its process ends', (wc: any) => wc.emit('render-process-gone', {}, { reason: 'crashed' })]
  ])('goes away when %s, and the new tab loads by itself', async (_name, fail) => {
    const view = await ready()
    fail(view.webContents)
    expect(view.webContents).toBeUndefined()
    newTab()
    expect(pages()).toHaveLength(1)
    expect(pages()[0].visible).toBe(true)
  })

  it('stays when only a frame in it fails', async () => {
    const view = await ready()
    view.webContents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'https://ads.test/', false)
    expect(pages()).toEqual([view])
  })

  it('goes away after 30 minutes', async () => {
    const view = await ready()
    vi.advanceTimersByTime(31 * 60_000)
    expect(view.webContents).toBeUndefined()
  })

  it('loads again after a sign-in on its site, but not after a search', async () => {
    const view = await ready()
    const tab = viewOn(A).webContents
    tab.emit('did-navigate', {}, `${NEW_TAB_URL}/search?q=snow`, 200)
    tab.emit('did-navigate', {}, B, 200)
    expect(pages()).toEqual([view])
    tab.emit('did-navigate', {}, `${NEW_TAB_URL}/`, 200)
    expect(view.webContents).toBeUndefined()
    vi.advanceTimersByTime(2000)
    expect(pages()).toHaveLength(1)
  })

  it('closes before the data of its space is wiped', async () => {
    const view = await ready()
    let open = true
    fake.clearStorage = async () => void (open = view.webContents !== undefined)
    ipc('space-delete', 'personal')
    await settle()
    expect(open).toBe(false)
  })

  it('asks for no permission until a tab takes it', async () => {
    const wc = (await ready()).webContents
    const ask = () => new Promise((resolve) => wc.session.request(wc, 'notifications', resolve, { requestingUrl: NEW_TAB_URL }))
    expect(await ask()).toBe(false)
    expect(fake.boxes).toEqual([])
    newTab()
    expect(await ask()).toBe(true)
    expect(fake.boxes).toHaveLength(1)
  })

  it('is closed at quit and does not come back', async () => {
    const view = await ready()
    fake.app.quit()
    vi.advanceTimersByTime(5000)
    expect(view.webContents).toBeUndefined()
    expect(pages()).toHaveLength(0)
  })
})

describe('a tab that wakes from sleep', () => {
  const LOCAL = 'http://localhost:5173/'
  /** Tab a goes from one page to another, then sleeps behind tab b. */
  async function sleepOn(first: string, second: string) {
    putTabs(saved('a', first), saved('b', B))
    await start()
    ipc('activate', 'a')
    ipc('navigate', 'a', second)
    ipc('activate', 'b')
    vi.advanceTimersByTime(11 * 60_000)
    expect(state().tabs[0]!.sleeping).toBe(true)
  }
  const woken = () => fake.views.at(-1).webContents

  it('gets its history back and loads nothing twice', async () => {
    await sleepOn(A, 'https://a.com/second')
    ipc('activate', 'a')
    await settle()
    expect(woken().loaded).toEqual([A, 'https://a.com/second'])
    expect(woken().reloads).toBe(0)
  })
  it('asks the server again for an agent, before the agent can read', async () => {
    await sleepOn(A, 'https://a.com/second')
    const page = host().wc('a') as unknown as { loaded: string[] }
    expect(page.loaded).toEqual([A, 'https://a.com/second', 'https://a.com/second'])
  })
  it('asks a local server again after the page is back', async () => {
    await sleepOn(LOCAL, `${LOCAL}second`)
    ipc('activate', 'a')
    expect(woken().reloads).toBe(0)
    await settle()
    expect(woken().reloads).toBe(1)
  })
})

it('sends one state for many changes in one frame', async () => {
  putTabs(saved('a', A))
  await start()
  ipc('activate', 'a')
  vi.advanceTimersByTime(100)
  const states = () => main().webContents.sent.filter(([channel]: [string]) => channel === 'state')
  const before = states().length
  for (let n = 0; n < 50; n++) viewOn(A).webContents.emit('page-title-updated', {}, `Title ${n}`)
  vi.advanceTimersByTime(100)
  expect(states().length - before).toBe(2)
  expect(states().at(-1)[1].tabs[0].title).toBe('Title 49')
})

describe('a tab of the user that an agent works in', () => {
  it('does not fall asleep right after the agent reads it', async () => {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'b')
    vi.advanceTimersByTime(29_000)
    const page = host().wc('a')!
    vi.advanceTimersByTime(1_000)
    expect(page.isDestroyed()).toBe(false)
  })

  it.each([
    ['a call runs', { step: 'wait', waiting: null }],
    ['the agent waits for a sign-in', { step: null, waiting: 'signin' }]
  ])('does not fall asleep while %s', async (_name, work) => {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'b')
    const page = host().wc('a')!
    server.shared.set('a', ['bot'])
    server.agents = [{ client: 'bot', profiles: ['personal'], stopped: false, ...work }]
    vi.advanceTimersByTime(20 * 60_000)
    expect(page.isDestroyed()).toBe(false)
  })
})

describe('a background tab that is still in use', () => {
  it('does not sleep in a short silence of its sound', async () => {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    const page = viewOn(A).webContents
    page.isCurrentlyAudible = () => true
    ipc('activate', 'b')
    vi.advanceTimersByTime(20 * 60_000)
    page.isCurrentlyAudible = () => false
    vi.advanceTimersByTime(60_000)
    expect(page.destroyed).toBe(false)
    vi.advanceTimersByTime(11 * 60_000)
    expect(page.destroyed).toBe(true)
  })

  it('stays awake with unsaved work, and asks the user nothing', async () => {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    const page = viewOn(A).webContents
    page.unsaved = true
    ipc('activate', 'b')
    vi.advanceTimersByTime(30 * 60_000)
    expect(page.destroyed).toBe(false)
    expect(fake.boxes).toEqual([])
    page.unsaved = false
    vi.advanceTimersByTime(11 * 60_000)
    expect(state().tabs[0]).toMatchObject({ id: 'a', sleeping: true })
  })
})

it('leaves the keyboard alone when an agent closes the tab on screen', async () => {
  putTabs(saved('a', A))
  await start()
  ipc('activate', 'a')
  const id = host().newTab('personal', B, 'bot')!
  ipc('activate', id)
  const before = viewOn(A).webContents.focused
  host().closeTab(id)
  expect(state().activeTabId).toBe('a')
  expect(viewOn(A).webContents.focused).toBe(before)
})

it('reloads the page from the menu, and not the window of snowy', async () => {
  putTabs(saved('a', A))
  await start()
  ipc('activate', 'a')
  menuItem('View', 'Reload').click()
  expect(viewOn(A).webContents.reloads).toBe(1)
})

describe('developer tools', () => {
  const press = (label: string) => menuItem('View', label).click()
  async function onPage() {
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    return viewOn(A).webContents
  }

  it('open and close on the page in front, not on the window of snowy', async () => {
    const page = await onPage()
    // A role would act on whatever has the keyboard.
    expect(menuItem('View', 'Toggle Developer Tools').role).toBeUndefined()
    press('Toggle Developer Tools')
    // With no options the tools dock inside the page view.
    expect(page.tools).toEqual({ options: undefined })
    expect(main().webContents.tools).toBeNull()
    press('Toggle Developer Tools')
    expect(page.tools).toBeNull()
  })

  it.each([
    ['Inspect Element', 'DevToolsAPI.enterInspectElementMode()'],
    ['JavaScript Console', "DevToolsAPI.showPanel('console')"]
  ])('%s opens the tools of the page, and works when they are open already', async (label, script) => {
    const page = await onPage()
    press(label)
    await settle()
    expect(page.toolScripts).toEqual([script])
    press(label)
    await settle()
    expect(page.toolScripts).toEqual([script, script])
    expect(main().webContents.tools).toBeNull()
  })

  it.each(['home', 'devices-open'])('do nothing while %s covers the page', async (channel) => {
    const page = await onPage()
    ipc(channel, true)
    for (const label of ['Toggle Developer Tools', 'Inspect Element', 'JavaScript Console']) press(label)
    expect([page.tools, main().webContents.tools]).toEqual([null, null])
  })

  it('start no element picker while an agent can use the tab, until the user takes it over', async () => {
    const page = await onPage()
    server.shared.set('a', ['bot'])
    press('Inspect Element')
    await settle()
    // The click of the agent would pick an element and never reach the page.
    expect(page.tools).toBeNull()
    expect(notices()).toEqual([['notice', 'Take over the tab to inspect it']])
    server.taken.add('a')
    press('Inspect Element')
    await settle()
    expect(page.toolScripts).toEqual(['DevToolsAPI.enterInspectElementMode()'])
  })

  it('keep their tab awake until they close', async () => {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    const page = viewOn(A).webContents
    press('Toggle Developer Tools')
    ipc('activate', 'b')
    vi.advanceTimersByTime(30 * 60_000)
    expect(page.destroyed).toBe(false)
    page.closeDevTools()
    vi.advanceTimersByTime(11 * 60_000)
    expect(page.destroyed).toBe(true)
  })

  it('of snowy itself open in their own window, and only in development', async () => {
    await onPage()
    press('snowy Developer Tools')
    expect(main().webContents.tools).toEqual({ options: { mode: 'detach' } })
    await start(() => void (fake.app.isPackaged = true))
    expect(menuItem('View', 'snowy Developer Tools')).toBeUndefined()
    fake.app.isPackaged = false
  })
})

it('opens a popup of a background tab behind the page the user reads', async () => {
  putTabs(saved('a', A), saved('b', B))
  await start()
  ipc('activate', 'b')
  host().wc('a')
  viewOn(A).webContents.openHandler({ url: 'https://popup.com/' })
  expect(state().activeTabId).toBe('b')
  expect(viewOn('https://popup.com/')).toBeDefined()
})

describe('a pop-up that is more than an address', () => {
  const BLOB = 'blob:https://a.com/1'
  async function opener() {
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    return viewOn(A).webContents
  }

  it('keeps the page Chromium made for it, in a tab that never sleeps', async () => {
    const page = await opener()
    const made = new page.constructor(page.session)
    const answer = page.openHandler({ url: BLOB })
    expect(answer.overrideBrowserWindowOptions.webPreferences).toMatchObject({ partition: 'persist:personal', sandbox: true })
    expect(answer.createWindow({ webContents: made })).toBe(made)
    expect(state().tabs.at(-1)).toMatchObject({ id: state().activeTabId, url: BLOB })
    expect(made.loaded).toEqual([])
    ipc('activate', 'a')
    vi.advanceTimersByTime(30 * 60_000)
    expect(made.destroyed).toBe(false)
  })

  it('sends the data of a form when there is no page yet', async () => {
    const page = await opener()
    const data = [{ type: 'rawData', bytes: Buffer.from('amount=42') }]
    const postBody = { contentType: 'multipart/form-data', boundary: 'x', data }
    const opened = page.openHandler({ url: B, postBody }).createWindow({})
    expect(opened.loaded).toEqual([B])
    expect(opened.loadOptions).toMatchObject({ postData: data, extraHeaders: 'content-type: multipart/form-data; boundary=x' })
  })

  it('asks before a mail link opens another app, and loads nothing in the page', async () => {
    const page = await opener()
    fake.response = 0
    expect(page.openHandler({ url: 'mailto:x@a.com' })).toEqual({ action: 'deny' })
    await settle()
    expect(fake.boxes.map((box) => box.message)).toEqual(['Allow https://a.com to open mailto links in another app?'])
    expect(page.loaded).toEqual([A])
  })

  it.each([
    ['an agent tab', BLOB, true],
    ['a refused address', 'about:blank#blocked', false]
  ])('does not open for %s', async (_what, url, byAgent) => {
    const page = await opener()
    if (byAgent) host().newTab('personal', B, 'bot')
    expect((byAgent ? viewOn(B).webContents : page).openHandler({ url })).toEqual({ action: 'deny' })
  })
})

describe('a tab made behind', () => {
  const C = 'https://c.com/'
  const D = 'https://d.com/'
  const ids = () => state().tabs.map((tab) => tab.id)
  const urls = () => state().tabs.map((tab) => tab.url)
  const cmdClick = (page: any, url: string, more: object = {}) => page.openHandler({ url, disposition: 'background-tab', ...more })

  /** `a` is on screen, `b` is below it in the sidebar. */
  async function opener() {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    return viewOn(A).webContents
  }

  it('loads next to its opener, in the order of the clicks, and leaves the user and the keyboard', async () => {
    const page = await opener()
    const before = page.focused
    cmdClick(page, C)
    cmdClick(page, D)
    expect(urls()).toEqual([A, C, D, B])
    expect(state().activeTabId).toBe('a')
    expect(page.focused).toBe(before)
    expect(viewOn(C).webContents.focused).toBe(0)
    expect(viewOn(C).options.webPreferences).toMatchObject({ focusOnNavigation: false })
  })

  it.each(['back', 'forward', 'reload'])('gets the keyboard from the %s button once it is in front', async (button) => {
    const page = await opener()
    cmdClick(page, C)
    const made = viewOn(C).webContents
    const id = state().tabs[1]!.id
    ipc(button, id)
    expect(made.focused).toBe(0)
    ipc('activate', id)
    const before = made.focused
    ipc(button, id)
    expect(made.focused).toBe(before + 1)
  })

  it('gets the keyboard from a page picked in the hold menu of Back', async () => {
    const page = await opener()
    cmdClick(page, C)
    const made = viewOn(C).webContents
    const id = state().tabs[1]!.id
    ipc('activate', id)
    made.navigationHistory.getAllEntries = () => [{ url: A, title: 'a' }, { url: C, title: 'c' }]
    made.navigationHistory.getActiveIndex = () => 1
    ipc('history-menu', id, true)
    const before = made.focused
    fake.menus.at(-1)[0].click()
    expect(made.focused).toBe(before + 1)
  })

  it('is a new tab also when the address is open already', async () => {
    const page = await opener()
    cmdClick(page, B)
    expect(urls()).toEqual([A, B, B])
    expect(state().activeTabId).toBe('a')
  })

  it.each(['foreground-tab', 'new-window'])('comes to the front for a %s', async (disposition) => {
    const page = await opener()
    page.openHandler({ url: C, disposition })
    expect(state().tabs.find((tab) => tab.id === state().activeTabId)?.url).toBe(C)
    expect(viewOn(C).options.webPreferences).toMatchObject({ focusOnNavigation: true })
  })

  it.each([
    ['a form with data', B, { postBody: { contentType: 'application/x-www-form-urlencoded', data: [] } }],
    ['an empty pop-up', 'about:blank', {}]
  ])('keeps the page Chromium made for %s behind, next to its opener', async (_what, url, more) => {
    const page = await opener()
    const made = new page.constructor(page.session)
    const answer = cmdClick(page, url, more)
    expect(answer.overrideBrowserWindowOptions.webPreferences).toMatchObject({ focusOnNavigation: false })
    answer.createWindow({ webContents: made })
    expect(urls()).toEqual([A, url, B])
    expect(state().activeTabId).toBe('a')
    expect(made.focused).toBe(0)
  })

  it('stays under Home', async () => {
    const page = await opener()
    ipc('home', true)
    cmdClick(page, C)
    expect(state()).toMatchObject({ home: true, activeTabId: 'a' })
  })

  it('still asks before a mail link opens another app', async () => {
    const page = await opener()
    fake.response = 0
    cmdClick(page, 'mailto:x@a.com')
    await settle()
    expect(fake.boxes).toHaveLength(1)
    expect(ids()).toEqual(['a', 'b'])
  })

  it('is not made for an agent tab', async () => {
    await opener()
    host().newTab('personal', C, 'bot')
    const count = ids().length
    expect(cmdClick(viewOn(C).webContents, D)).toEqual({ action: 'deny' })
    expect(ids()).toHaveLength(count)
  })

  it('comes from the window as a new tab, and leaves Home in front', async () => {
    await opener()
    ipc('home', true)
    ipc('open', B, 'personal', 'personal-main', false, true)
    expect(urls()).toEqual([A, B, B])
    expect(state()).toMatchObject({ home: true, activeTabId: 'a' })
    expect(fake.views.at(-1).options.webPreferences).toMatchObject({ focusOnNavigation: false })
  })

  it('comes to the front from the window unless asked to stay behind', async () => {
    await opener()
    ipc('open', C, 'personal', 'personal-main', false, 'yes')
    expect(state().tabs.find((tab) => tab.id === state().activeTabId)?.url).toBe(C)
  })

  it('takes a start page of its own, not the spare', async () => {
    await opener()
    vi.advanceTimersByTime(2000)
    const spare = viewOn(NEW_TAB_URL)
    ipc('open', NEW_TAB_URL, 'personal', 'personal-main', false, true)
    expect(spare.attached).toBeNull()
    expect(fake.views.at(-1).options.webPreferences).toMatchObject({ focusOnNavigation: false })
    expect(state().activeTabId).toBe('a')
  })

  it('holds all of a mention, and leaves Home in front', async () => {
    server.mentions = [{ id: 'm', client: 'bot', at: 0, kind: 'pr', label: 'PR', url: B, profile: 'personal', links: [{ label: 'c', url: C }] }]
    await opener()
    ipc('home', true)
    ipc('mention-open', 'm', true)
    expect(urls()).toEqual([A, B, B, C])
    expect(state()).toMatchObject({ home: true, activeTabId: 'a' })
    expect(viewOn(C).options.webPreferences).toMatchObject({ focusOnNavigation: false })
  })
})

it('makes an agent tab that takes no focus and opens no dialog', async () => {
  await start()
  host().newTab('personal', B, 'bot')
  expect(viewOn(B).options.webPreferences).toMatchObject({ focusOnNavigation: false, disableDialogs: true })
})

describe('the look', () => {
  it('stays after a restart, and only the glass look asks macOS for the blur', async () => {
    await start()
    expect(main().options.vibrancy).toBeUndefined()
    ipc('look', 'glass', 'nord')
    await settle()
    expect(main().vibrancy).toBe('sidebar')
    await start()
    expect(state().look).toMatchObject({ wallpaper: 'glass', colors: 'nord' })
    expect(main().options.vibrancy).toBe('sidebar')
  })

  it('copies the picture the user picked, and keeps it when another wallpaper is on', async () => {
    await start()
    fake.openPaths = [resolve('assets/icon-512.png')]
    ipc('look-picture')
    await vi.waitFor(() => expect(state().look.wallpaper).toBe('own'), 10_000)
    const copy = await ipc('look-picture-bytes')
    expect([...copy.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff])
    ipc('look', 'mist', 'auto')
    await settle()
    expect(state().look).toMatchObject({ wallpaper: 'mist', own: { id: expect.any(Number) } })
  })

  it('keeps the look and says so when the file is not a picture', async () => {
    await start()
    fake.openPaths = [resolve('README.md')]
    ipc('look-picture')
    await vi.waitFor(() => expect(notices().at(-1)?.[1]).toBe('Could not change the look: not a picture'), 10_000)
    expect(state().look.wallpaper).toBe('mist')
  })

  it('takes a change only from the window', async () => {
    await start()
    fake.ipc.get('look')!({ sender: {} }, 'dunes', 'auto')
    await settle()
    expect(state().look.wallpaper).toBe('mist')
    expect(await fake.ipc.get('look-picture-bytes')!({ sender: {} })).toBeNull()
  })
})

it('gives only an agent tab the preload that stops its page from printing, in every frame', async () => {
  putTabs(saved('a', A))
  await start()
  ipc('activate', 'a')
  host().newTab('personal', B, 'bot')
  expect(viewOn(B).options.webPreferences).toMatchObject({
    preload: expect.stringMatching(/preload\/agent-page\.js$/),
    nodeIntegrationInSubFrames: true,
    sandbox: true,
    contextIsolation: true
  })
  expect(viewOn(A).options.webPreferences).not.toHaveProperty('preload')
})

describe('the size of a page', () => {
  const agentSize = { width: 1280, height: 800 }
  const pageArea = { width: 1024, height: 736 }

  it('is set before an agent tab joins the window, and fits the window once the user opens it', async () => {
    await start()
    const id = host().newTab('personal', B, 'bot')!
    expect(viewOn(B).attached).toEqual(agentSize)
    expect(viewOn(B).bounds).toMatchObject({ ...agentSize, x: -1480 })
    // Round corners would cut a screenshot, so only the page on screen has them.
    expect(viewOn(B).radius).toBe(0)
    ipc('activate', id)
    expect(viewOn(B).bounds).toMatchObject({ ...pageArea, x: 248 })
    expect(viewOn(B).radius).toBeGreaterThan(0)
    ipc('home', true)
    expect(viewOn(B).bounds).toMatchObject({ ...pageArea, x: -1224 })
    expect(viewOn(B).radius).toBe(0)
  })

  it('is the page area for a tab of the user that loads behind', async () => {
    server.mentions = [{ id: 'm', profile: 'personal', url: A, links: [{ url: B }] }]
    await start()
    ipc('mention-open', 'm')
    expect(viewOn(B).attached).toEqual(pageArea)
  })
})

describe('the logs of a page', () => {
  it('are read from the view of the tab', async () => {
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    server.shared.set('a', ['bot'])
    const page = viewOn(A).webContents
    page.emit('console-message', { level: 'error', message: 'boom', sourceId: '', lineNumber: 0 })
    page.session.completed({ webContentsId: page.id, method: 'GET', resourceType: 'xhr', statusCode: 404, url: B })
    expect(host().readLog('a', 'bot', 'console', false, () => true)).toEqual({ entries: [{ level: 'error', text: 'boom' }], more: 0 })
    expect(host().readLog('a', 'bot', 'network', false, () => true)).toEqual({
      entries: [{ method: 'GET', type: 'xhr', status: 404, url: B }],
      more: 0
    })
  })

  it('do not load a sleeping tab', async () => {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'b')
    expect(host().readLog('a', 'bot', 'console', false, () => true)).toEqual({ entries: [], more: 0 })
    expect(viewOn(A)).toBeUndefined()
    expect(state().tabs[0]?.sleeping).toBe(true)
  })
})

it('says why a sleeping tab is not recorded', async () => {
  putTabs(saved('a', A))
  await start()
  ipc('recording:toggle')
  expect(notices()).toEqual([['notice', 'Open the tab to record it']])
})

describe('closing the main window', () => {
  it('quits, even with an approval card open', async () => {
    await start()
    void (server.deps as ServerDeps).confirmWrite(
      { client: 'bot', what: 'Click', sites: [], minutes: 10, guard: null, device: null, from: null, sensitive: null },
      new AbortController().signal
    )
    main().destroy()
    expect(fake.quits).toBe(1)
  })

  it('saves the recording that runs', async () => {
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    ipc('recording:toggle')
    await settle()
    const encoder = fake.windows.at(-1)
    main().destroy()
    expect(encoder.webContents.sent.map(([channel]: [string]) => channel)).toContain('recorder:stop')
    encoder.destroy()
    await settle()
  })
})

describe('closing the window while an agent is in use', () => {
  const hidden = () => !main().destroyed && !main().isVisible() && fake.quits === 0
  const reopen = () => fake.app.emit('did-become-active')

  async function startWith(...agents: object[]): Promise<void> {
    putTabs(saved('a', A))
    await start()
    server.agents = agents
  }

  it('hides it, and shows it when snowy becomes active, every time', async () => {
    await startWith(agent())
    for (const hides of [1, 2]) {
      main().close()
      expect(hidden()).toBe(true)
      expect(fake.appHides).toBe(hides)
      reopen()
      expect(main().isVisible()).toBe(true)
    }
  })

  it('counts a shell agent for 10 minutes after its last call', async () => {
    await startWith(agent({ connected: false, lastAt: Date.now() - 60_000 }))
    main().close()
    expect(hidden()).toBe(true)
    reopen()
    vi.advanceTimersByTime(10 * 60_000)
    main().close()
    expect(main().destroyed).toBe(true)
    expect(fake.quits).toBe(1)
  })

  it.each([
    ['there is no agent', []],
    ['the only agent is stopped', [agent({ stopped: true })]]
  ])('quits when %s', async (_name, agents) => {
    await startWith(...agents)
    main().close()
    expect(main().destroyed).toBe(true)
    expect(fake.quits).toBe(1)
  })

  it('quits when all agents are stopped', async () => {
    await startWith(agent())
    menuItem('Agents', 'Stop All Agents').click()
    main().close()
    expect(main().destroyed).toBe(true)
  })

  it('lets a quit destroy the window', async () => {
    await startWith(agent())
    fake.app.quit()
    expect(main().destroyed).toBe(true)
  })

  it('does not show the window before a first close', async () => {
    await startWith(agent())
    main().hide()
    reopen()
    expect(main().isVisible()).toBe(false)
  })

  it('leaves full screen first, and hides once when closed twice', async () => {
    await startWith(agent())
    main().fullScreen = true
    const hide = vi.fn()
    main().on('hide', hide)
    main().close()
    main().close()
    expect(main().isVisible()).toBe(true)
    await settle()
    expect(hidden()).toBe(true)
    expect(main().isFullScreen()).toBe(false)
    expect(hide).toHaveBeenCalledTimes(1)
    expect(fake.appHides).toBe(1)
  })

  it('does not hide after a quit that comes while it leaves full screen', async () => {
    await startWith(agent())
    main().fullScreen = true
    main().close()
    fake.app.quit()
    await settle()
    expect(main().destroyed).toBe(true)
    expect(fake.appHides).toBe(0)
  })

  it('goes Home and stops the device capture when Devices is open', async () => {
    await startWith(agent())
    ipc('devices-open', true)
    main().close()
    expect(state()).toMatchObject({ home: true, devices: false })
    expect(server.deviceStops).toBe(1)
  })

  it('saves the recording that runs', async () => {
    await startWith(agent())
    ipc('activate', 'a')
    ipc('recording:toggle')
    await settle()
    const encoder = fake.windows.at(-1)
    main().close()
    expect(encoder.webContents.sent.map(([channel]: [string]) => channel)).toContain('recorder:stop')
    encoder.destroy()
    await settle()
  })

  it('takes the pointer overlay away, and brings it back', async () => {
    await startWith(agent())
    ipc('activate', host().newTab('personal', B, 'bot'))
    const overlay = fake.windows.find((window) => window.file.endsWith('overlay.html'))
    expect(overlay.isVisible()).toBe(true)
    main().close()
    expect(overlay.isVisible()).toBe(false)
    reopen()
    expect(overlay.isVisible()).toBe(true)
  })
})

describe('the speed of a shared tab', () => {
  const changed = () => (server.deps as ServerDeps).onChange()
  const throttled = (url = A): boolean => viewOn(url).webContents.backgroundThrottling

  async function shared(): Promise<void> {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    ipc('activate', 'b')
    server.agents = [agent()]
    server.shared.set('a', ['bot'])
    changed()
  }

  it('is full while an agent can use it', async () => {
    await shared()
    expect(throttled()).toBe(false)
    expect(throttled(B)).toBe(true)
  })

  it.each([
    ['is not shared any more', () => server.shared.clear()],
    ['has a stopped agent', () => (server.agents = [agent({ stopped: true })])]
  ])('is normal when the tab %s', async (_name, end) => {
    await shared()
    end()
    changed()
    expect(throttled()).toBe(true)
  })

  it('follows Stop All Agents and Resume Agents', async () => {
    await shared()
    menuItem('Agents', 'Stop All Agents').click()
    expect(throttled()).toBe(true)
    menuItem('Agents', 'Resume Agents').click()
    expect(throttled()).toBe(false)
  })

  it('is normal after the grant expires', async () => {
    await shared()
    server.agents = []
    vi.advanceTimersByTime(30_000)
    expect(throttled()).toBe(true)
  })

  it('is full when a shared tab wakes', async () => {
    putTabs(saved('a', A), saved('b', B))
    await start()
    server.agents = [agent()]
    server.shared.set('a', ['bot'])
    host().wc('a')
    expect(throttled()).toBe(false)
  })

  it('never changes for a tab of an agent', async () => {
    await start()
    host().newTab('personal', B, 'bot')
    server.shared.set(state().tabs.at(-1)!.id, ['bot'])
    changed()
    expect(throttled(B)).toBe(false)
  })
})

describe('a saved file that cannot be used', () => {
  const onDisk = (name: string) => readFileSync(file(name), 'utf8')

  it('keeps the tabs of every space when spaces.json is cut off', async () => {
    put('spaces.json', '[{"id":"personal","na')
    putTabs(saved('a', A), saved('w', B, 'work'))
    await start()
    expect(onDisk('spaces.json.bad')).toBe('[{"id":"personal","na')
    await start()
    expect(state().tabs.map((tab) => tab.id)).toEqual(['a', 'w'])
  })

  it('keeps a bookmarks.json that is cut off, and tells the user', async () => {
    const cut = '{"version":1,"bookmarks":[{"title":"Old","url":"https://old.test/"'
    put('bookmarks.json', cut)
    put('tabs.json', 'x')
    await start()
    expect(onDisk('bookmarks.json.bad')).toBe(cut)
    expect(notices()).toEqual([
      ['notice', 'Could not read tabs.json and bookmarks.json. The old file is kept with .bad at the end.']
    ])
  })
})

it('keeps a Files folder on a disk that is not mounted', async () => {
  const away = '/Volumes/snowy-not-mounted/work'
  put('files-roots.json', [away])
  fake.openPaths = [dir]
  await start()
  await ipc('files:add-root')
  expect(JSON.parse(readFileSync(file('files-roots.json'), 'utf8'))).toEqual([away, dir])
})

describe('the address of a tab', () => {
  const ZIP = 'https://a.com/big.zip'

  async function download(page: any, url: string): Promise<void> {
    page.session.emit('will-download', {}, new FakeDownload(url, 'big.zip'), page)
    await settle()
  }

  async function shownPage(): Promise<any> {
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    const page = viewOn(A).webContents
    page.emit('did-navigate', {}, A)
    return page
  }

  it('changes only when the page arrives, so a download leaves it alone', async () => {
    const page = await shownPage()
    ipc('navigate', 'a', ZIP)
    await download(page, ZIP)
    expect(state().tabs.map((tab) => tab.url)).toEqual([A])
    page.emit('did-navigate', {}, B)
    expect(state().tabs[0]?.url).toBe(B)
  })

  it('does not keep the title of the page before', async () => {
    const page = await shownPage()
    page.emit('page-title-updated', {}, 'First page')
    page.emit('did-navigate', {}, B)
    expect(state().tabs[0]?.title).toBe('')
  })

  it('is what the user asked for when the first load fails', async () => {
    await start()
    ipc('open', A, 'personal', 'personal-main', false)
    ipc('navigate', state().activeTabId, B)
    expect(state().tabs.find((tab) => tab.id === state().activeTabId)?.url).toBe(B)
  })

  it('goes back when an address typed for a sleeping tab is a download', async () => {
    putTabs(saved('a', A))
    await start()
    ipc('navigate', 'a', ZIP)
    await download(viewOn(ZIP).webContents, ZIP)
    expect(state().tabs.map((tab) => tab.url)).toEqual([A])
  })

  it('closes a new tab whose first load is a download, and does not offer it again', async () => {
    const page = await shownPage()
    page.openHandler({ url: ZIP })
    await download(viewOn(ZIP).webContents, ZIP)
    expect(state().tabs.map((tab) => tab.id)).toEqual(['a'])
    expect(state().activeTabId).toBe('a')
    expect(state().closedCount['personal']).toBe(0)
  })

  it.each([
    [0, true],
    [1, false]
  ])('asks before a page with unsaved work is left (answer %i)', async (response, leaves) => {
    const page = await shownPage()
    fake.response = response
    const preventDefault = vi.fn()
    page.emit('will-prevent-unload', { preventDefault })
    expect(preventDefault).toHaveBeenCalledTimes(leaves ? 1 : 0)
    expect(fake.boxes).toHaveLength(1)
  })

  it('leaves such a page of an agent tab without a question', async () => {
    await start()
    host().newTab('personal', B, 'bot')
    const preventDefault = vi.fn()
    viewOn(B).webContents.emit('will-prevent-unload', { preventDefault })
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(fake.boxes).toEqual([])
  })
})

it('tells the window which space to use when no tab is open', async () => {
  putTabs(saved('a', A), saved('w', B, 'work'))
  await start()
  ipc('activate', 'w')
  ipc('close', 'w')
  expect(state()).toMatchObject({ activeTabId: null, activeProfileId: 'work' })
})

it('lists every open tab in the command bar, with a long address cut', async () => {
  const many = Array.from({ length: 70 }, (_, i) => saved(`t${i}`, `https://site${i}.com/${'x'.repeat(1000)}`))
  putTabs(...many)
  await start()
  fake.appMenu
    .find((menu) => menu.label === 'File')
    .submenu.find((item: any) => item.label === 'Command Bar')
    .click()
  const { tabs } = JSON.parse(fake.windows.at(-1).query.data)
  expect(tabs).toHaveLength(70)
  expect(tabs[0].url.length).toBeLessThan(1000)
})

it('does not offer to delete the last space', async () => {
  put('spaces.json', [{ id: 'personal', name: 'Personal' }])
  await start()
  ipc('space-menu', 'personal')
  const item = (label: string) => fake.menus.at(-1).find((entry: any) => entry.label === label)
  expect(item('Delete space...').enabled).toBe(false)
  expect(item('Copy space').enabled).not.toBe(false)
})

it('shows a sleeping tab that a mention loads as awake', async () => {
  putTabs(saved('a', A), saved('b', B))
  server.mentions = [
    { id: 'm', client: 'bot', at: 0, kind: 'pr', label: 'PR', url: B, profile: 'personal', links: [{ label: 'a', url: A }] }
  ]
  await start()
  ipc('mention-open', 'm')
  expect(state().tabs.map((tab) => tab.sleeping)).toEqual([false, false])
})

it('ends the glow of an action that ended while the user was on Home', async () => {
  await start()
  const id = host().newTab('personal', B, 'bot')!
  ipc('activate', id)
  const { emitAgentEvent } = await import('./agent/pointer')
  const page = viewOn(B).webContents
  emitAgentEvent(page, { kind: 'busy', on: true })
  ipc('home', true)
  emitAgentEvent(page, { kind: 'busy', on: false })
  ipc('home', false)
  const overlay = fake.windows.find((window) => window.file.endsWith('overlay.html'))
  expect(overlay.webContents.sent.at(-1)).toEqual(['agent-event', { kind: 'busy', on: false }])
})

it('draws a changing pixel for a screenshot, and takes it away after', async () => {
  await start()
  const { contentView } = fake.windows[0]
  const stop = host().keepDrawing()
  const [pixel] = contentView.pixels
  await expect.poll(() => new Set(pixel.colours).size).toBe(2)
  stop()
  expect(contentView.pixels).toEqual([])
})

it('drops the repo label when a tab moves to another port and the lookup fails', async () => {
  putTabs(saved('a', 'http://localhost:3000/'))
  await start()
  ipc('activate', 'a')
  await settle()
  expect(state().tabs[0]?.source).toEqual({ repo: 'shop', branch: 'main' })
  viewOn('http://localhost:3000/').webContents.emit('did-navigate', {}, 'http://localhost:5000/')
  await settle()
  expect(state().tabs[0]?.source).toBeNull()
})

describe('Close Group', () => {
  const closeGroup = async () => {
    ipc('group-menu', 'personal-main')
    fake.menus.at(-1)[0].click()
    await settle()
  }
  beforeEach(async () => {
    stopped.length = 0
    putTabs(saved('a', 'http://localhost:3000/'))
    await start()
    ipc('activate', 'a')
    await settle()
  })

  it.each([
    ['Close and Stop Server', 0, [], [3000]],
    ['Close Only', 1, [], []],
    ['Cancel', 2, ['a'], []]
  ])('on %s', async (_name, response, tabs, ports) => {
    fake.response = response
    await closeGroup()
    expect(fake.boxes.at(-1)).toMatchObject({ detail: ':3000 shop main', defaultId: 1, cancelId: 2 })
    expect(state().tabs.map((tab) => tab.id)).toEqual(tabs)
    expect(stopped).toEqual(ports)
  })

  it('says so when the server still runs', async () => {
    fake.response = 0
    await closeGroup()
    expect(notices().at(-1)).toEqual(['notice', 'The server on :3000 still runs'])
  })

  it('asks before it closes more tabs than Reopen can bring back', async () => {
    ipc('close', 'a')
    for (let n = 0; n < 6; n++) ipc('open', `${B}?n=${n}`, 'personal', 'personal-main', false)
    fake.response = 1
    await closeGroup()
    expect(fake.boxes.at(-1)).toMatchObject({ buttons: ['Close Group', 'Cancel'], defaultId: 1, cancelId: 1 })
    expect(fake.boxes.at(-1).detail).toContain('only 5 of its 6 tabs')
    expect(state().tabs).toHaveLength(6)
    fake.response = 0
    await closeGroup()
    expect(state().tabs).toEqual([])
    expect(stopped).toEqual([])
  })

  it('asks nothing when no tab of the group is local', async () => {
    ipc('close', 'a')
    await closeGroup()
    expect(fake.boxes).toEqual([])
  })
})

describe('pinned tabs', () => {
  const tabMenu = (id: string) => {
    ipc('tab-menu', id)
    return fake.menus.at(-1)
  }
  const pin = (id: string) => tabMenu(id)[0].click()
  const closeKey = () => menuItem('File', 'Close Tab').click()
  const C = 'https://c.com/'

  async function openTabs() {
    putTabs(saved('a', A), saved('b', B), saved('c', C))
    await start()
    ipc('activate', 'a')
  }

  it('pins and unpins from the menu of the tab, and saves it over a restart', async () => {
    await openTabs()
    expect(tabMenu('c').map((item: any) => item.label).slice(0, 3)).toEqual(['Pin Tab', undefined, 'New Tab Below'])
    pin('c')
    expect(tabMenu('c')[0].label).toBe('Unpin Tab')
    await start()
    expect(state().tabs.filter((tab) => tab.pinned)).toMatchObject([{ id: 'c', sleeping: true }])
    pin('c')
    expect(state().tabs.some((tab) => tab.pinned)).toBe(false)
  })

  it('offers no pin for the tab of an agent', async () => {
    await openTabs()
    const id = host().newTab('personal', 'https://agent.com/', 'bot')!
    expect(tabMenu(id).map((item: any) => item.label)).not.toContain('Pin Tab')
  })

  it('keeps a pinned tab and its page on Cmd+W, and shows the unpinned tab used last', async () => {
    await openTabs()
    ipc('activate', 'c')
    vi.advanceTimersByTime(1000)
    ipc('activate', 'b')
    vi.advanceTimersByTime(1000)
    ipc('activate', 'a')
    pin('a')
    closeKey()
    expect(state().activeTabId).toBe('b')
    expect(state().tabs).toHaveLength(3)
    expect(viewOn(A)!.webContents.isDestroyed()).toBe(false)
    closeKey()
    expect(state().tabs.map((tab) => tab.id)).toEqual(['c', 'a'])
  })

  it('goes Home on Cmd+W when only pinned and agent tabs are left, and then does nothing', async () => {
    await openTabs()
    pin('a')
    ipc('close', 'b')
    ipc('close', 'c')
    host().newTab('personal', 'https://agent.com/', 'bot')
    const before = main().webContents.focused
    closeKey()
    expect(state()).toMatchObject({ home: true, activeTabId: 'a' })
    expect(main().webContents.focused).toBe(before + 1)
    closeKey()
    expect(state().tabs.map((tab) => tab.id)).toContain('a')
    expect(state().home).toBe(true)
  })

  it('still closes a pinned tab on the close of its own page', async () => {
    await openTabs()
    pin('a')
    viewOn(A)!.webContents.close()
    await settle()
    expect(state().tabs.map((tab) => tab.id)).not.toContain('a')
  })

  it.each([
    ['the last unpinned tab closes', async () => ipc('close', 'c')],
    ['the last group closes', async () => {
      ipc('group-menu', 'personal-main')
      fake.menus.at(-1)[0].click()
    }]
  ])('shows Home and wakes no pin when %s', async (_name, close) => {
    await openTabs()
    await start()
    pin('a')
    pin('b')
    ipc('activate', 'c')
    const before = main().webContents.focused
    await close()
    await settle()
    expect(state()).toMatchObject({ home: true, activeTabId: null })
    expect(state().tabs.map((tab) => [tab.id, tab.sleeping])).toEqual([['a', true], ['b', true]])
    expect(main().webContents.focused).toBe(before + 1)
  })

  it('counts the pinned tabs first for Cmd+1 and Ctrl+Tab', async () => {
    await openTabs()
    pin('c')
    const press = (label: string) => {
      menuItem('Go', label).click()
      return state().activeTabId
    }
    expect([press('Tab 1'), press('Next Tab'), press('Next Tab'), press('Next Tab')]).toEqual(['c', 'a', 'b', 'c'])
  })

  it.each([
    ['Close in its menu', (id: string) => tabMenu(id).find((item: any) => item.label === 'Close').click()],
    ['a close from the window', (id: string) => ipc('close', id)]
  ])('leaves a pinned tab on %s, as Cmd+W does', async (_name, close) => {
    await openTabs()
    pin('a')
    close('a')
    expect(state().tabs).toHaveLength(3)
    expect(state().activeTabId).not.toBe('a')
  })

  it.each([
    ['Duplicate', A],
    ['New Tab Below', NEW_TAB_URL]
  ])('puts an unpinned tab first in the group on %s of a pinned tab', async (label, url) => {
    await openTabs()
    pin('b')
    tabMenu('b').find((item: any) => item.label === label).click()
    const rows = state().tabs.filter((tab) => !tab.pinned)
    expect(rows.map((tab) => tab.url)).toEqual([label === 'Duplicate' ? B : url, A, C])
  })

  it('asks on quit about unsaved work in a pinned tab', async () => {
    await openTabs()
    pin('a')
    viewOn(A)!.webContents.unsaved = true
    menuItem('snowy', 'Quit snowy').click()
    await settle()
    expect(fake.boxes).toMatchObject([{ message: 'Quit with unsaved changes?' }])
  })

  it('keeps a pinned tab whose first load after sleep is a download', async () => {
    putTabs(saved('a', A), { ...saved('b', B), pinned: true } as ReturnType<typeof saved>)
    await start()
    ipc('activate', 'b')
    const page = viewOn(B)!.webContents
    page.session.emit('will-download', {}, new FakeDownload(B, 'big.zip'), page)
    await settle()
    expect(state().tabs.map((tab) => tab.id)).toEqual(['a', 'b'])
  })

  it('asks about no pinned tab on Close Group', async () => {
    await openTabs()
    pin('a')
    viewOn(A)!.webContents.unsaved = true
    ipc('group-menu', 'personal-main')
    fake.menus.at(-1)[0].click()
    await settle()
    expect(fake.boxes).toEqual([])
    expect(state().tabs.map((tab) => tab.id)).toEqual(['a'])
  })

  it('keeps a pinned tab through Close Group', async () => {
    await openTabs()
    pin('b')
    ipc('group-menu', 'personal-main')
    fake.menus.at(-1)[0].click()
    await settle()
    expect(state().tabs.map((tab) => tab.id)).toEqual(['b'])
  })
})

it('copies a question, or one block of it, from the text of the question only', async () => {
  const text = 'Run this?\n```\nnpm test\n```'
  server.questions = [{ id: 'q', client: 'bot', text, options: [], askedAt: 0 }]
  await start()
  expect([await ipc('question-copy', 'q'), await ipc('question-copy', 'q', 1)]).toEqual([true, true])
  expect(fake.copied).toEqual([{ text }, { 'text/plain': 'npm test' }])
  // A plain text block, a place past the end, a number as text and an unknown question.
  for (const args of [['q', 0], ['q', 2], ['q', '1'], ['gone', 1]]) expect(await ipc('question-copy', ...args)).toBe(false)
  expect(fake.copied).toHaveLength(2)
})

describe('deleted spaces', () => {
  it('stays deleted, and its id stays taken, when snowy quits during the wipe', async () => {
    await start()
    fake.clearStorage = () => new Promise<void>(() => undefined)
    ipc('space-delete', 'work')
    await settle()
    await start()
    expect(state().profiles.map((profile) => profile.id)).toEqual(['personal'])
    ipc('space-add', 'Work')
    expect(state().profiles.at(-1)?.id).toBe('work-2')
  })

  it('loses its agents and its data, even when the agent access cannot be saved', async () => {
    await start()
    const wipe = vi.fn(async () => undefined)
    fake.clearStorage = wipe
    server.dropFails = true
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    ipc('space-delete', 'work')
    await settle()
    logged.mockRestore()
    expect(server.dropped).toEqual(['work'])
    expect(wipe).toHaveBeenCalled()
  })
})

describe('copy space', () => {
  const copy = (id = 'work') => {
    ipc('space-menu', id)
    fake.menus.at(-1).find((item: any) => item.label === 'Copy space').click()
  }
  const names = () => state().profiles.map((profile) => profile.name)
  // The copy reads and writes real files, so `settle` may be too short.
  const until = async (done: () => boolean) => {
    while (!done()) await new Promise((resolve) => setImmediate(resolve))
    await settle()
  }
  /** Holds every copy of the Work space at its first step. */
  const hold = () => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    fake.sessions.get('persist:work').cookies.flushStore = () => held
    return release
  }

  beforeEach(async () => {
    mkdirSync(file('Partitions/work'), { recursive: true })
    put('Partitions/work/Cookies', 'jar')
    putTabs(saved('w', A, 'work'))
    await start()
    ipc('activate', 'w')
  })

  it('makes a saved space with the logins and one new tab', async () => {
    fake.sessions.get('persist:work').jar.push({ name: 'sid', value: '1', domain: 'a.com', hostOnly: true, session: true })
    copy()
    await until(() => state().tabs.length === 2)
    expect(JSON.parse(readFileSync(file('spaces.json'), 'utf8')).at(-1)).toEqual({ id: 'work-copy', name: 'Work copy' })
    expect(state().tabs.at(-1)).toMatchObject({ profileId: 'work-copy', url: NEW_TAB_URL })
    expect(readFileSync(file('Partitions/work-copy/Cookies'), 'utf8')).toBe('jar')
    expect(existsSync(file('Partitions/.copying'))).toBe(false)
    expect(fake.sessions.get('persist:work-copy').jar).toMatchObject([{ name: 'sid', url: 'http://a.com/' }])
  })

  it('shows nothing before the files are copied, and a second click makes no second space', async () => {
    const release = hold()
    copy()
    copy()
    await settle()
    expect(names()).toEqual(['Personal', 'Work'])
    release()
    await until(() => state().tabs.length === 2)
    expect(names()).toEqual(['Personal', 'Work', 'Work copy'])
  })

  it('keeps "copy" at the end of a long name', async () => {
    ipc('space-rename', 'work', 'a'.repeat(40))
    copy()
    await until(() => state().tabs.length === 2)
    expect(names().at(-1)).toBe(`${'a'.repeat(35)} copy`)
  })

  it('leaves no space and says why when the copy fails', async () => {
    fake.sessions.get('persist:work').cookies.flushStore = async () => {
      throw new Error('disk full')
    }
    copy()
    await settle()
    expect(names()).toEqual(['Personal', 'Work'])
    expect(notices().at(-1)).toEqual(['notice', 'Could not copy the space: disk full'])
  })

  it('gives no agent the new space', async () => {
    server.deps.grants.create('bot', ['work'], 60_000)
    copy()
    await until(() => state().tabs.length === 2)
    expect(server.deps.grants.list().flatMap((grant: any) => grant.profiles)).not.toContain('work-copy')
  })

  it('removes what a crash left of a copy', async () => {
    mkdirSync(file('Partitions/.copying'))
    await start()
    expect(existsSync(file('Partitions/.copying'))).toBe(false)
  })
})

describe('web page permissions', () => {
  const request = (page: any, permission: string, details: object = {}) =>
    new Promise<boolean>((resolve) => page.session.request(page, permission, resolve, { requestingUrl: A, ...details }))

  async function userPage(): Promise<any> {
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    return viewOn(A).webContents
  }

  it('asks the user once per site and keeps the answer', async () => {
    const page = await userPage()
    fake.response = 0
    expect(await request(page, 'media', { mediaTypes: ['video', 'audio'] })).toBe(false)
    expect(await request(page, 'media', { mediaTypes: ['video'] })).toBe(false)
    expect(fake.boxes.map((box) => box.message)).toEqual([`Allow https://a.com to use your camera and use your microphone?`])
  })

  it('grants what the user allowed, to the request and to the check', async () => {
    const page = await userPage()
    expect(page.session.check(page, 'geolocation', A, {})).toBe(false)
    expect(await request(page, 'geolocation')).toBe(true)
    expect(page.session.check(page, 'geolocation', A, {})).toBe(true)
    expect(page.session.check(page, 'geolocation', B, {})).toBe(false)
  })

  it('allows fullscreen without a question', async () => {
    const page = await userPage()
    expect(await request(page, 'fullscreen')).toBe(true)
    expect(fake.boxes).toEqual([])
  })

  it('refuses a permission it has no words for, without a question', async () => {
    const page = await userPage()
    expect(await request(page, 'hid')).toBe(false)
    expect(await request(page, 'storage-access')).toBe(true)
    expect(fake.boxes).toEqual([])
  })

  it('gives the tab of an agent nothing that needs a question', async () => {
    await userPage()
    host().newTab('personal', B, 'bot')
    const page = viewOn(B).webContents
    expect(await request(page, 'media', { mediaTypes: ['video'] })).toBe(false)
    expect(await request(page, 'openExternal', { externalURL: 'mailto:x@a.com' })).toBe(false)
    expect(page.session.check(page, 'notifications', B, {})).toBe(false)
    expect(fake.boxes).toEqual([])
  })

  it('asks for each screen share, and keeps only a no', async () => {
    const page = await userPage()
    expect(await request(page, 'display-capture', { mediaTypes: ['video'] })).toBe(true)
    expect(page.session.check(page, 'display-capture', A, {})).toBe(false)
    fake.response = 0
    expect(await request(page, 'display-capture', { mediaTypes: ['video'] })).toBe(false)
    expect(await request(page, 'display-capture', { mediaTypes: ['video'] })).toBe(false)
    expect(fake.boxes.map((box) => box.message)).toEqual(Array(2).fill('Allow https://a.com to record your screen?'))
  })

  it('refuses a screen share from the tab of an agent', async () => {
    await userPage()
    host().newTab('personal', B, 'bot')
    expect(await request(viewOn(B).webContents, 'display-capture')).toBe(false)
    expect(fake.boxes).toEqual([])
  })

  it('refuses a screen share while an agent can use the tab, and not after the user takes it over', async () => {
    const page = await userPage()
    server.shared.set('a', ['bot'])
    expect(await request(page, 'display-capture')).toBe(false)
    expect(fake.boxes).toEqual([])
    server.taken.add('a')
    expect(await request(page, 'display-capture')).toBe(true)
  })

  it('lets one yes answer one screen request, and queues no other', async () => {
    const page = await userPage()
    const both = [request(page, 'display-capture'), request(page, 'display-capture')]
    expect(await Promise.all(both)).toEqual([true, false])
    expect(fake.boxes).toHaveLength(1)
    const sites = [request(page, 'display-capture'), request(page, 'display-capture', { requestingUrl: B })]
    expect(await Promise.all(sites)).toEqual([true, false])
    expect(fake.boxes).toHaveLength(2)
  })

  it('refuses when an agent gets the tab while the question is open', async () => {
    const page = await userPage()
    const answer = request(page, 'display-capture')
    server.shared.set('a', ['bot'])
    expect(await answer).toBe(false)
    expect(fake.boxes).toHaveLength(1)
  })

  it.each([
    ['the screen', 'display-capture', {}],
    ['the camera', 'media', { mediaTypes: ['video'] }]
  ])('keeps a tab that got %s awake until it loads another page', async (_name, permission, details) => {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    const page = viewOn(A).webContents
    expect(await request(page, permission, details)).toBe(true)
    ipc('activate', 'b')
    page.emit('did-navigate-in-page', {}, `${A}#two`, true)
    vi.advanceTimersByTime(30 * 60_000)
    expect(page.destroyed).toBe(false)
    page.emit('did-navigate', {}, `${A}next`, 200)
    vi.advanceTimersByTime(11 * 60_000)
    expect(page.destroyed).toBe(true)
  })

  it('lets a tab sleep after a no to the camera', async () => {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    const page = viewOn(A).webContents
    fake.response = 0
    expect(await request(page, 'media', { mediaTypes: ['video'] })).toBe(false)
    ipc('activate', 'b')
    vi.advanceTimersByTime(11 * 60_000)
    expect(page.destroyed).toBe(true)
  })

  it('leaves the pick to macOS, and refuses with a reason where macOS has no picker', async () => {
    const page = await userPage()
    expect(page.session.displayOptions).toEqual({ useSystemPicker: true })
    const streams: unknown[] = []
    page.session.display({}, (given: unknown) => streams.push(given))
    expect(streams).toEqual([null])
    expect(notices()).toEqual([['notice', 'Screen sharing needs macOS 15 or later']])
  })
})

describe('a certificate that is not trusted', () => {
  const APP = 'https://app.test/'
  const open = (page: any, url: string, { cert = 'c1', main = true } = {}) =>
    new Promise<boolean>((resolve) =>
      fake.app.emit('certificate-error', { preventDefault: () => undefined }, page, url, 'net::ERR_CERT', { fingerprint: cert }, resolve, main)
    )

  async function pageOf(owner: string | null = null): Promise<any> {
    if (owner) host().newTab('personal', B, owner)
    else ipc('open', A, 'personal', 'personal-main', false)
    return viewOn(owner ? B : A).webContents
  }

  beforeEach(() => start())

  it.each(['https://localhost:3000/', 'https://api.localhost/', 'https://127.0.0.1/', 'https://127.1.2.3/', 'https://[::1]/', 'wss://localhost/hmr'])(
    'opens %s with no question, for an agent too',
    async (url) => {
      expect(await open(await pageOf('bot'), url)).toBe(true)
      expect(fake.boxes).toEqual([])
    }
  )

  it.each([
    'https://example.com/', 'https://app.test.example.com/', 'https://mytest/', 'https://localhost.example.com/',
    'https://8.8.8.8/', 'https://172.32.0.1/', 'https://10.0.0.1.example.com/', 'https://[2606:4700::1]/'
  ])('refuses %s with no question', async (url) => {
    expect(await open(await pageOf(), url)).toBe(false)
    expect(fake.boxes).toEqual([])
  })

  it.each(['https://app.test/', 'https://nas.local/', 'https://10.0.0.5/', 'https://172.16.4.4/', 'https://192.168.1.1:8443/', 'https://[fd00::1]/', 'https://app.test./'])(
    'asks about %s',
    async (url) => {
      fake.response = 0
      expect(await open(await pageOf(), url)).toBe(false)
      expect(fake.boxes).toHaveLength(1)
    }
  )

  it('asks again after a no, and keeps a yes for the host, its other ports and its sockets', async () => {
    const page = await pageOf()
    fake.response = 0
    expect(await open(page, APP)).toBe(false)
    fake.response = 1
    expect(await open(page, APP)).toBe(true)
    expect(await open(page, 'wss://app.test:4000/hmr', { main: false })).toBe(true)
    expect(fake.boxes).toHaveLength(2)
    expect(fake.boxes[0].message).toBe('Open app.test with a certificate that is not trusted?')
  })

  it('asks again for another certificate, host or space', async () => {
    const page = await pageOf()
    await open(page, APP)
    await open(page, APP, { cert: 'c2' })
    await open(page, 'https://other.test/')
    ipc('open', 'https://work.example/', 'work', 'work-main', false)
    await open(viewOn('https://work.example/').webContents, APP)
    expect(fake.boxes).toHaveLength(4)
  })

  it('shows one question at a time', async () => {
    const page = await pageOf()
    expect(await Promise.all([open(page, APP), open(page, APP), open(page, 'https://b.test/')])).toEqual([true, true, false])
    expect(fake.boxes).toHaveLength(1)
  })

  it('asks nothing for a tab that is not in front, such as one an agent moves', async () => {
    const page = await pageOf()
    ipc('home', true)
    expect(await open(page, APP)).toBe(false)
    ipc('home', false)
    main().hide()
    expect(await open(page, APP)).toBe(false)
    main().show()
    ipc('open', B, 'personal', 'personal-main', false)
    expect(await open(page, APP)).toBe(false)
    expect(fake.boxes).toEqual([])
  })

  it('does not let a public page reach a server on this machine, and lets a local page', async () => {
    const page = await pageOf()
    expect(await open(page, 'wss://localhost:5173/hmr', { main: false })).toBe(false)
    page.emit('did-navigate', {}, 'http://localhost:3000/')
    expect(await open(page, 'https://localhost:4000/api', { main: false })).toBe(true)
    page.emit('did-navigate', {}, APP)
    expect(await open(page, 'https://localhost:4000/api', { main: false })).toBe(true)
    expect(fake.boxes).toEqual([])
  })

  it('asks nothing for an agent tab or a part of a page, and both follow the yes of the user', async () => {
    const [page, agent] = [await pageOf(), await pageOf('bot')]
    expect(await open(agent, APP)).toBe(false)
    expect(await open(page, APP, { main: false })).toBe(false)
    expect(fake.boxes).toEqual([])
    await open(page, APP)
    expect(await open(agent, APP)).toBe(true)
    expect(fake.boxes).toHaveLength(1)
  })
})

describe('the site in the address field', () => {
  const load = (page: any, url: string) => {
    page.loaded.push(url)
    page.emit('did-navigate', {}, url, 200)
  }
  const heading = (page: any, url: string, more: object = {}) =>
    page.emit('did-start-navigation', { url, isMainFrame: true, isSameDocument: false, ...more })
  const request = (page: any, permission: string, details: object = {}) =>
    new Promise<boolean>((resolve) => page.session.request(page, permission, resolve, { requestingUrl: A, ...details }))
  const allowCertificate = (page: any, url: string) =>
    new Promise<boolean>((resolve) =>
      fake.app.emit('certificate-error', { preventDefault: () => undefined }, page, url, 'net::ERR_CERT', { fingerprint: 'c1' }, resolve, true)
    )

  async function userPage(url = A): Promise<any> {
    putTabs(saved('a', url))
    await start()
    ipc('activate', 'a')
    const page = viewOn(url).webContents
    load(page, url)
    return page
  }

  const openMenu = (): any[] => {
    ipc('site-menu', 10, 40)
    return fake.menus.at(-1) ?? []
  }
  const item = (label: string) => openMenu().find((entry) => entry.label === label)
  const choose = (label: string, choice: string) => item(label).submenu.find((entry: any) => entry.label === choice).click()
  const deleteItem = () => openMenu().find((entry) => entry.label?.startsWith('Delete cookies'))

  it.each([
    ['https://a.com/', 'secure'],
    ['http://a.com/', 'insecure'],
    ['http://localhost:3000/', 'local'],
    ['http://app.localhost/', 'local'],
    ['http://127.0.0.1:8080/', 'local'],
    ['http://[::1]/', 'local'],
    ['http://localhost.a.com/', 'insecure'],
    ['file:///tmp/notes.html', 'file']
  ])('reads %s as %s', async (url, connection) => {
    await userPage(url)
    expect(state().connection).toBe(connection)
  })

  it('says nothing before the page loads, on Home, on Devices, and for a blank page', async () => {
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    expect(state().connection).toBeNull()
    const page = viewOn(A).webContents
    load(page, A)
    ipc('home', true)
    expect(state().connection).toBeNull()
    ipc('devices-open', true)
    expect(state().connection).toBeNull()
    ipc('devices-open', false)
    expect(state().connection).toBe('secure')
    load(page, 'about:blank')
    expect(state().connection).toBeNull()
  })

  it('never shows a lock while the page leaves for another site, and keeps it for a move inside the site', async () => {
    const page = await userPage()
    heading(page, 'https://a.com/next')
    heading(page, B, { isMainFrame: false })
    heading(page, B, { isSameDocument: true })
    expect(state().connection).toBe('secure')
    heading(page, B)
    expect(state().connection).toBeNull()
    expect(openMenu()).toEqual([])
    // Cancelled, so the old page stays.
    page.emit('did-stop-loading')
    expect(state().connection).toBe('secure')
    page.emit('did-redirect-navigation', { url: B, isMainFrame: true, isSameDocument: false })
    expect(state().connection).toBeNull()
    load(page, 'http://b.com/')
    expect(state().connection).toBe('insecure')
  })

  it('shows nothing for a page that failed', async () => {
    const page = await userPage()
    page.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://gone.example/', true)
    expect(state().connection).toBeNull()
    page.emit('did-stop-loading')
    expect(state().connection).toBeNull()
  })

  it('shows a certificate the user allowed as not trusted, on that port only', async () => {
    const page = await userPage()
    expect(await allowCertificate(page, 'https://app.test/')).toBe(true)
    load(page, 'https://app.test/later')
    expect(state().connection).toBe('untrusted')
    load(page, 'https://app.test:8443/')
    expect(state().connection).toBe('secure')
  })

  it('does not mark a certificate the user refused', async () => {
    const page = await userPage()
    fake.response = 0
    expect(await allowCertificate(page, 'https://app.test/')).toBe(false)
    load(page, 'https://app.test/')
    expect(state().connection).toBe('secure')
  })

  it('lists the answers of this site in this space, and changes them', async () => {
    const page = await userPage()
    fake.response = 0
    await request(page, 'geolocation')
    await request(page, 'notifications', { requestingUrl: B })
    expect(openMenu().flatMap((entry) => entry.label ?? [])).toEqual([
      'Connection is secure', 'Location: Denied', 'Delete cookies and data of a.com...'
    ])
    choose('Location: Denied', 'Allow')
    expect(page.session.check(page, 'geolocation', A, {})).toBe(true)
    choose('Location: Allowed', 'Deny')
    expect(page.session.check(page, 'geolocation', A, {})).toBe(false)
    expect(await request(page, 'geolocation')).toBe(false)
    expect(fake.boxes).toHaveLength(2)
    choose('Location: Denied', 'Ask Again')
    fake.response = 1
    expect(await request(page, 'geolocation')).toBe(true)
    expect(fake.boxes).toHaveLength(3)
  })

  it('offers no Allow for the screen, which is asked each time', async () => {
    const page = await userPage()
    fake.response = 0
    await request(page, 'display-capture')
    expect(item('Screen recording: Denied').submenu.flatMap((entry: any) => entry.label ?? [])).toEqual(['Deny', 'Ask Again'])
  })

  it('reloads the pages of the site when the camera is taken back, and not when it is given', async () => {
    const page = await userPage()
    await request(page, 'media', { mediaTypes: ['video'] })
    ipc('open', `${A}two`, 'personal', 'personal-main', false)
    const second = viewOn(`${A}two`).webContents
    load(second, `${A}two`)
    ipc('open', B, 'personal', 'personal-main', false)
    const other = viewOn(B).webContents
    load(other, B)
    ipc('activate', 'a')
    const loads = [page, second, other].map((wc) => vi.spyOn(wc, 'loadURL'))
    choose('Camera: Allowed', 'Allow')
    expect(loads.flatMap((spy) => spy.mock.calls)).toEqual([])
    choose('Camera: Allowed', 'Deny')
    expect(loads.map((spy) => spy.mock.calls)).toEqual([[[A]], [[`${A}two`]], []])
    // The page behind has unsaved work. It must not keep the camera without a word.
    fake.boxes.length = 0
    fake.response = 0
    const preventDefault = vi.fn()
    second.emit('will-prevent-unload', { preventDefault })
    expect([fake.boxes.length, preventDefault.mock.calls.length]).toEqual([1, 1])
  })

  // `reload` does nothing on a page that came from a form, and a load of an address with a fragment only scrolls.
  it('loads the address the page is on now, without its fragment, and never calls reload', async () => {
    const page = await userPage()
    await request(page, 'media', { mediaTypes: ['video'] })
    page.emit('did-navigate-in-page', {}, `${A}room/7#chat`, true)
    page.emit('did-navigate-in-page', {}, B, false)
    const loads = vi.spyOn(page, 'loadURL')
    choose('Camera: Allowed', 'Deny')
    expect(loads.mock.calls).toEqual([[`${A}room/7`]])
    expect(page.reloads).toBe(0)
  })

  it('reloads a page of another site that holds the site in a frame', async () => {
    const page = await userPage()
    await request(page, 'media', { mediaTypes: ['video'] })
    ipc('open', B, 'personal', 'personal-main', false)
    const outer = viewOn(B).webContents
    load(outer, B)
    outer.frames = ['https://ads.example/', `${A}embed`]
    ipc('activate', 'a')
    const loads = vi.spyOn(outer, 'loadURL')
    choose('Camera: Allowed', 'Deny')
    expect(loads.mock.calls).toEqual([[B]])
  })

  it('neither reloads an agent tab of the site nor gives it what the user allowed', async () => {
    const page = await userPage()
    await request(page, 'media', { mediaTypes: ['video'] })
    host().newTab('personal', `${A}agent`, 'bot')
    const agentPage = viewOn(`${A}agent`).webContents
    load(agentPage, `${A}agent`)
    expect(await request(agentPage, 'media', { mediaTypes: ['video'] })).toBe(false)
    const loads = [page, agentPage].map((wc) => vi.spyOn(wc, 'loadURL'))
    choose('Camera: Allowed', 'Deny')
    expect(loads.map((spy) => spy.mock.calls.length)).toEqual([1, 0])
    expect(fake.menus).toHaveLength(1)
  })

  it('deletes only the cookies the host receives, the data of its origin, and then reloads', async () => {
    const page = await userPage('https://shop.a.co.uk/')
    page.session.jar.push(
      { name: 'host', domain: 'shop.a.co.uk', path: '/' },
      { name: 'own', domain: '.shop.a.co.uk', path: '/cart' },
      { name: 'parent', domain: '.a.co.uk', path: '/' },
      { name: 'parent-host-only', domain: 'a.co.uk', path: '/' },
      { name: 'sibling', domain: 'www.a.co.uk', path: '/' },
      { name: 'child', domain: 'x.shop.a.co.uk', path: '/' },
      { name: 'lookalike', domain: 'op.a.co.uk', path: '/' },
      { name: 'stranger', domain: '.b.co.uk', path: '/' }
    )
    const loads = vi.spyOn(page, 'loadURL')
    deleteItem().click()
    await settle()
    expect(fake.boxes[0]).toMatchObject({ message: 'Delete cookies and data of shop.a.co.uk?', buttons: ['Cancel', 'Delete'], defaultId: 0 })
    expect(fake.boxes[0].detail).toContain('in the space "Personal" only. Some cookies belong to all of a.co.uk,')
    expect(page.session.removed).toEqual([
      ['https://shop.a.co.uk/', 'host'],
      ['https://shop.a.co.uk/cart', 'own'],
      ['https://shop.a.co.uk/', 'parent']
    ])
    expect(page.session.cleared).toEqual([expect.objectContaining({ origin: 'https://shop.a.co.uk' })])
    expect(page.session.cleared[0].storages).not.toContain('cookies')
    expect(page.session.signInsForgotten).toBe(1)
    expect(loads.mock.calls).toEqual([['https://shop.a.co.uk/']])
  })

  it('after a delete, reloads each tab that shows the site now, not the page the question started on', async () => {
    const page = await userPage()
    ipc('open', `${A}two`, 'personal', 'personal-main', false)
    const second = viewOn(`${A}two`).webContents
    load(second, `${A}two`)
    ipc('activate', 'a')
    const loads = [page, second].map((wc) => vi.spyOn(wc, 'loadURL'))
    deleteItem().click()
    // The page moves while the question is open.
    load(page, B)
    await settle()
    expect(loads.map((spy) => spy.mock.calls)).toEqual([[], [[`${A}two`]]])
  })

  it.each([
    ['http://localhost:3000/', true],
    ['https://a.com/', false]
  ])('says that a delete on %s covers every port only when the address has one', async (url, ported) => {
    await userPage(url)
    fake.response = 0
    deleteItem().click()
    await settle()
    expect(fake.boxes[0].detail.includes('every port of localhost')).toBe(ported)
    expect(fake.boxes[0].detail.includes('port')).toBe(ported)
  })

  it('deletes nothing after Cancel', async () => {
    const page = await userPage()
    page.session.jar.push({ name: 'sid', domain: 'a.com', path: '/' })
    fake.response = 0
    const loads = vi.spyOn(page, 'loadURL')
    deleteItem().click()
    await settle()
    expect([page.session.removed, page.session.cleared, loads.mock.calls]).toEqual([[], [], []])
  })

  it('tells the user when the delete fails', async () => {
    const page = await userPage()
    fake.clearStorage = async () => {
      throw new Error('disk full')
    }
    const loads = vi.spyOn(page, 'loadURL')
    deleteItem().click()
    await settle()
    expect(notices()).toEqual([['notice', 'Could not delete the data: disk full']])
    expect(loads).not.toHaveBeenCalled()
  })

  it('has no delete for a local file', async () => {
    await userPage('file:///tmp/notes.html')
    expect(openMenu().flatMap((entry) => entry.label ?? [])).toEqual(['A file on this computer', 'No permissions asked'])
  })

  it('opens the menu only for the window, with numbers', async () => {
    await userPage()
    ipc('site-menu', 'x', 40)
    ipc('site-menu', Number.NaN, 40)
    fake.ipc.get('site-menu')!({ sender: viewOn(A).webContents }, 10, 40)
    expect(fake.menus).toEqual([])
  })
})

describe('an HTTP sign-in', () => {
  const SITE = 'http://a.test/'
  const challenge = { isProxy: false, scheme: 'basic', host: 'a.test', port: 80, realm: 'Staging' }
  /** Every call of the callback, so a second call shows. */
  function login(page: any, url = SITE, { first = true, navigation = false, auth = {} } = {}) {
    const calls: unknown[][] = []
    const event = { preventDefault: vi.fn() }
    const details = { url, pid: 1, firstAuthAttempt: first, isRequestForNavigation: navigation }
    fake.app.emit('login', event, page, details, { ...challenge, ...auth }, (...args: unknown[]) => calls.push(args))
    return { calls, event }
  }
  /** The sign-in cards that are open now. */
  const cards = () => fake.windows.filter((win) => !win.destroyed && win.query?.data.includes('"sign-in"'))
  const card = () => JSON.parse(cards()[0].query.data)
  const answer = async (name: unknown, password: unknown) => {
    fake.ipc.get('prompt:sign-in')!({ sender: cards()[0].webContents }, name, password)
    await settle()
  }
  const cancel = async () => {
    fake.ipc.get('prompt:answer')!({ sender: cards()[0].webContents }, false)
    await settle()
  }
  const navigate = (page: any, url: string) =>
    page.emit('did-start-navigation', { url, isMainFrame: true, isSameDocument: false })

  /** A tab of the user, in front, with a loaded page. */
  async function pageOn(url = SITE): Promise<any> {
    ipc('open', url, 'personal', 'personal-main', false)
    await settle()
    return viewOn(url).webContents
  }

  beforeEach(() => start())

  it('asks over the window and gives the answer to Chromium once', async () => {
    const page = await pageOn()
    const asked = login(page)
    await settle()
    expect(asked.event.preventDefault).toHaveBeenCalled()
    expect(card()).toEqual({ kind: 'sign-in', host: 'a.test', proxy: false, insecure: true, wrong: false })
    expect(cards()[0].options.parent).toBe(main())
    await answer('ada', 's3cret-pass')
    expect(asked.calls).toEqual([['ada', 's3cret-pass']])
    expect(cards()).toEqual([])
    // Nothing snowy writes, shows or loads holds the answer.
    const written = readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((name) => statSync(join(dir, name)).isFile())
      .map((name) => readFileSync(join(dir, name), 'utf8'))
    fake.app.emit('before-quit', { preventDefault: () => undefined })
    const seen = JSON.stringify([written, readFileSync(file('tabs.json'), 'utf8'), main().webContents.sent, page.loaded])
    expect(seen).not.toContain('s3cret-pass')
    expect(seen).not.toContain('ada')
  })

  it('takes an answer only from its own card, and only as two short strings', async () => {
    const asked = login(await pageOn())
    await settle()
    const send = fake.ipc.get('prompt:sign-in')!
    send({ sender: main().webContents }, 'eve', 'x')
    await answer('ada', 'x'.repeat(4097))
    await answer(7, 'x')
    expect(asked.calls).toEqual([])
    await answer('', 'token')
    expect(asked.calls).toEqual([['', 'token']])
  })

  it('says when the site is https, or a proxy asks', async () => {
    const page = await pageOn('https://a.test/')
    login(page, 'https://a.test/')
    await settle()
    expect(card()).toMatchObject({ insecure: false, proxy: false })
    await cancel()
    navigate(page, 'https://b.test/')
    login(page, 'https://b.test/x.png', { auth: { isProxy: true, host: 'proxy.lan', port: 3128 } })
    await settle()
    expect(card()).toMatchObject({ host: 'proxy.lan:3128', proxy: true, insecure: false })
  })

  it('cancels a request from another site inside the page, and asks for the page it goes to', async () => {
    const page = await pageOn()
    for (const [url, navigation] of [['http://evil.test/x.png', false], ['http://evil.test/frame', true], ['https://a.test/x.png', false]] as const) {
      const asked = login(page, url, { navigation })
      await settle()
      expect(asked.calls).toEqual([[]])
    }
    expect(cards()).toEqual([])
    // A move to another site: the old page is still on screen while the server asks.
    page.committed = SITE
    navigate(page, 'http://b.test/private#part')
    login(page, 'http://b.test/private', { navigation: true })
    await settle()
    expect(card().host).toBe('b.test')
  })

  it('follows a redirect of the page to another site', async () => {
    const page = await pageOn()
    page.committed = SITE
    navigate(page, 'http://a.test/go')
    page.emit('did-redirect-navigation', { url: 'http://c.test/in', isMainFrame: true })
    login(page, 'http://c.test/in', { navigation: true })
    await settle()
    expect(card().host).toBe('c.test')
  })

  it('asks only the page on screen of the user', async () => {
    const page = await pageOn()
    host().newTab('personal', B, 'bot')
    const agentPage = viewOn(B).webContents
    const refused = async (from: any, url = SITE) => {
      const asked = login(from, url)
      await settle()
      expect(asked.calls).toEqual([[]])
    }
    await refused(agentPage, B)
    await refused(null)
    ipc('home', true)
    await refused(page)
    ipc('home', false)
    main().hide()
    await refused(page)
    main().show()
    await pageOn('http://other.test/')
    await refused(page)
    expect(cards()).toEqual([])
  })

  it('asks nothing while an agent can use the tab, and says how to sign in', async () => {
    const page = await pageOn()
    server.shared.set(state().activeTabId!, ['bot'])
    const asked = login(page)
    await settle()
    expect(asked.calls).toEqual([[]])
    expect(cards()).toEqual([])
    expect(notices().at(-1)[1]).toBe('Take over the tab to sign in')
    server.taken.add(state().activeTabId!)
    login(page)
    await settle()
    expect(cards()).toHaveLength(1)
  })

  it('says how to sign in once for each page, however many requests it refuses', async () => {
    const page = await pageOn()
    server.shared.set(state().activeTabId!, ['bot'])
    const told = () => notices().filter(([, text]: [string, string]) => text === 'Take over the tab to sign in').length
    for (const name of ['a', 'b', 'c']) login(page, `http://a.test/${name}.png`)
    await settle()
    expect(told()).toBe(1)
    navigate(page, SITE)
    login(page)
    await settle()
    expect(told()).toBe(2)
  })

  it('asks nothing for an agent tab in front, even with its agent gone, until the user takes it over', async () => {
    const id = host().newTab('personal', B, 'bot')!
    ipc('activate', id)
    await settle()
    const page = viewOn(B)!.webContents
    const asked = login(page, B)
    await settle()
    expect([asked.calls, cards()]).toEqual([[[]], []])
    server.taken.add(id)
    login(page, B)
    await settle()
    expect(cards()).toHaveLength(1)
  })

  it('asks one question, and a request for the same place takes the same answer', async () => {
    const page = await pageOn()
    const first = login(page)
    const second = login(page, 'http://a.test/logo.png')
    const other = login(page, SITE, { auth: { realm: 'Admin' } })
    await settle()
    expect(cards()).toHaveLength(1)
    expect(other.calls).toEqual([[]])
    await answer('ada', 'pw')
    expect([first.calls, second.calls]).toEqual([[['ada', 'pw']], [['ada', 'pw']]])
  })

  it('asks again after a wrong password, and stops after three', async () => {
    const page = await pageOn()
    for (const first of [true, false, false]) {
      login(page, SITE, { first })
      await settle()
      expect(card().wrong).toBe(!first)
      await answer('ada', 'no')
    }
    const last = login(page, SITE, { first: false })
    await settle()
    expect([last.calls, cards()]).toEqual([[[]], []])
    navigate(page, SITE)
    login(page)
    await settle()
    expect(cards()).toHaveLength(1)
  })

  it('stops after a Cancel until the tab navigates', async () => {
    const page = await pageOn()
    const asked = login(page)
    await settle()
    await cancel()
    expect(asked.calls).toEqual([[]])
    const again = login(page, 'http://a.test/favicon.ico')
    // The server names the realm, so a new name must not bring the card back.
    const renamed = login(page, SITE, { auth: { realm: 'Other' } })
    await settle()
    expect([again.calls, renamed.calls, cards()]).toEqual([[[]], [[]], []])
    navigate(page, SITE)
    login(page)
    await settle()
    expect(cards()).toHaveLength(1)
  })

  /** A navigation that the page itself starts, such as a meta refresh or `location.reload()`. */
  const selfNavigate = (page: any, url: string) =>
    page.emit('did-start-navigation', { url, isMainFrame: true, isSameDocument: false, initiator: {} })

  it.each(['a Cancel', 'three wrong answers'])('keeps %s when the page loads itself again', async (end) => {
    const page = await pageOn()
    login(page)
    await settle()
    if (end === 'a Cancel') await cancel()
    else {
      await answer('ada', 'no')
      for (let n = 0; n < 2; n++) {
        login(page, SITE, { first: false })
        await settle()
        await answer('ada', 'no')
      }
      login(page, SITE, { first: false })
      await settle()
    }
    selfNavigate(page, SITE)
    const again = login(page)
    await settle()
    expect([again.calls, cards()]).toEqual([[[]], []])
    // A reload of the user, or an address the user types, starts over.
    navigate(page, SITE)
    login(page)
    await settle()
    expect(cards()).toHaveLength(1)
  })

  it('asks again when the page itself goes to another site', async () => {
    const page = await pageOn()
    login(page)
    await settle()
    await cancel()
    selfNavigate(page, 'http://b.test/')
    page.committed = 'http://b.test/'
    selfNavigate(page, SITE)
    page.committed = SITE
    login(page)
    await settle()
    expect(cards()).toHaveLength(1)
  })

  it.each<[string, (page: any) => unknown]>([
    ['the tab navigates away', (page) => navigate(page, B)],
    ['the tab closes', () => ipc('close', state().activeTabId)],
    ['Home covers the page', () => ipc('home', true)],
    ['another tab comes to the front', () => ipc('open', B, 'personal', 'personal-main', false)],
    ['the window hides', () => main().hide()],
    ['the window closes', () => main().destroy()]
  ])('takes the question away when %s', async (_case, leave) => {
    const page = await pageOn()
    const asked = login(page)
    await settle()
    leave(page)
    await settle()
    expect(asked.calls).toEqual([[]])
    expect(cards()).toEqual([])
  })

  it('asks again on a return to a tab it left without an answer', async () => {
    const page = await pageOn()
    login(page)
    await settle()
    const id = state().activeTabId
    ipc('home', true)
    ipc('activate', id)
    const asked = login(page)
    await settle()
    expect([asked.calls, cards().length]).toEqual([[], 1])
  })
})

describe('Cmd+Q', () => {
  const quit = () =>
    fake.appMenu
      .find((menu) => menu.label === 'snowy')
      .submenu.find((item: any) => item.accelerator === 'Cmd+Q')
      .click()
  const agent = (over: object = {}) => ({ client: 'bot', profiles: [], step: null, lastAt: Date.now(), stopped: false, ...over })
  const MINUTES = 60_000

  it.each([
    ['that ran a call a moment ago', () => agent()],
    ['with a call that runs for long', () => agent({ step: 'click', lastAt: Date.now() - 9 * MINUTES })]
  ])('asks about an agent %s, and quits only on Quit', async (_name, working) => {
    await start()
    server.agents = [working()]
    fake.response = 0
    quit()
    await settle()
    expect(fake.boxes[0]).toMatchObject({ message: 'bot may still be working. Quit anyway?', defaultId: 0, cancelId: 0 })
    expect(fake.quits).toBe(0)
    fake.response = 1
    quit()
    await settle()
    expect(fake.quits).toBe(1)
  })

  it('counts more than one agent, and asks once at a time', async () => {
    await start()
    server.agents = [agent(), agent({ client: 'codex' })]
    fake.response = 0
    quit()
    quit()
    await settle()
    expect(fake.boxes.map((box) => box.message)).toEqual(['2 agents may still be working. Quit anyway?'])
  })

  it.each([
    ['no agent', () => []],
    ['an agent that has been quiet for 5 minutes', () => [agent({ lastAt: Date.now() - 5 * MINUTES })]],
    ['a stopped agent', () => [agent({ stopped: true })]]
  ])('quits at once with %s', async (_name, agents) => {
    await start()
    server.agents = agents()
    quit()
    expect(fake.boxes).toEqual([])
    expect(fake.quits).toBe(1)
  })

  it('quits at once when all agents are stopped', async () => {
    await start()
    server.agents = [agent()]
    fake.appMenu
      .find((menu) => menu.label === 'Agents')
      .submenu.find((item: any) => item.label === 'Stop All Agents')
      .click()
    quit()
    expect(fake.quits).toBe(1)
  })
})

describe('the downloads list', () => {
  const sentTo = (channel: string) => main().webContents.sent.filter(([name]: [string]) => name === channel)
  const quit = () => menuItem('snowy', 'Quit snowy').click()
  const press = () => menuItem('View', 'Downloads').click()

  async function downloading(owner: string | null = null): Promise<FakeDownload> {
    await start()
    const page = owner ? viewOn(B)?.webContents : undefined
    let view = page
    if (!view) {
      if (owner) host().newTab('personal', B, owner)
      else ipc('open', B, 'personal', 'personal-main', false)
      view = viewOn(B).webContents
    }
    const item = new FakeDownload(A, 'big.zip')
    view.session.emit('will-download', {}, item, view)
    return item
  }

  it('sends the list to the window, shows the progress on the Dock, and takes actions by id', async () => {
    const item = await downloading()
    item.arrive(25, 100)
    vi.advanceTimersByTime(250)
    expect(ipc('downloads')).toMatchObject([{ name: 'big.zip', state: 'running', received: 25, total: 100 }])
    expect(main().progress).toBe(0.25)
    const [{ id }] = ipc('downloads')
    ipc('download', String(id), 'cancel')
    ipc('download', id, 'delete')
    expect(item.cancelled).toBe(false)
    ipc('download', id, 'cancel')
    vi.advanceTimersByTime(250)
    expect(sentTo('downloads').at(-1)[1]).toMatchObject([{ state: 'cancelled' }])
    expect(main().progress).toBe(-1)
    ipc('downloads:clear')
    expect(ipc('downloads')).toEqual([])
  })

  it('gives no list and takes no action from a page', async () => {
    const item = await downloading()
    const page = { sender: viewOn(B).webContents }
    expect(fake.ipc.get('downloads')!(page)).toEqual([])
    fake.ipc.get('download')!(page, ipc('downloads')[0].id, 'cancel')
    fake.ipc.get('downloads:clear')!(page)
    expect([item.cancelled, ipc('downloads').length]).toEqual([false, 1])
  })

  it("neither takes the keyboard nor asks anything for an agent's download", async () => {
    const item = await downloading('bot')
    item.arrive(1, 2)
    item.finish('completed')
    await settle()
    expect(ipc('downloads')).toMatchObject([{ by: 'bot', state: 'done' }])
    expect([main().webContents.focused, fake.boxes.length, sentTo('downloads:show').length]).toEqual([0, 0, 0])
    expect(state().sidebar).toBe(true)
  })

  it('opens from the menu with Option+Cmd+L, and brings a hidden sidebar back', async () => {
    await start()
    ipc('sidebar', false)
    expect(menuItem('View', 'Downloads').accelerator).toBe('Alt+CmdOrCtrl+L')
    press()
    expect(state().sidebar).toBe(true)
    expect(sentTo('downloads:show')).toHaveLength(1)
    expect(main().webContents.focused).toBe(1)
  })

  it('asks before Cmd+Q ends a download, also a paused one, and quits only on Quit', async () => {
    const item = await downloading()
    item.pause()
    fake.response = 0
    quit()
    await settle()
    expect(fake.boxes).toMatchObject([{ message: 'A download is not finished. Quit anyway?', defaultId: 0, cancelId: 0 }])
    expect(fake.boxes[0].detail).toBe('Downloads that are not finished are lost.')
    expect(fake.quits).toBe(0)
    fake.response = 1
    quit()
    await settle()
    expect(fake.quits).toBe(1)
  })

  it('asks one question for agents at work and downloads together', async () => {
    await downloading()
    server.agents = [agent({ lastAt: Date.now() })]
    fake.response = 0
    quit()
    await settle()
    expect(fake.boxes).toHaveLength(1)
    expect(fake.boxes[0].message).toBe('bot may still be working. Quit anyway?')
    expect(fake.boxes[0].detail).toContain('Downloads that are not finished are lost.')
  })

  it('asks before the close button ends a download, and stays open until Quit', async () => {
    await downloading()
    fake.response = 0
    main().close()
    await settle()
    expect(fake.boxes.map((box) => box.message)).toEqual(['A download is not finished. Quit anyway?'])
    expect([main().destroyed, fake.quits]).toEqual([false, 0])
    fake.response = 1
    main().close()
    await settle()
    expect([main().destroyed, fake.quits]).toEqual([true, 1])
  })

  it('hides without a question on close while an agent is in use', async () => {
    await downloading()
    server.agents = [agent()]
    main().close()
    expect([main().destroyed, main().isVisible(), fake.boxes.length]).toEqual([false, false, 0])
  })

  it('quits at once when every download has ended', async () => {
    const item = await downloading()
    item.finish('completed')
    quit()
    await settle()
    expect([fake.boxes.length, fake.quits]).toEqual([0, 1])
  })
})

describe('closing a tab with unsaved work', () => {
  const C = 'https://c.com/'
  const tabIds = () => state().tabs.map((tab) => tab.id)
  const page = (url: string) => viewOn(url).webContents
  const closeKey = () => menuItem('File', 'Close Tab').click()
  const STAY = 1
  const LEAVE = 0

  /** Tabs a and b, both with a page, and b in front. */
  async function open(...unsaved: string[]) {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    ipc('activate', 'b')
    for (const url of unsaved) page(url).unsaved = true
  }

  /** The reply to the question that comes after the page at `url` was asked to close. */
  function answerAfterProbe(url: string, reply: number) {
    const asked = page(url)
    const close = asked.close
    asked.close = (options?: object) => {
      fake.response = reply
      close(options)
    }
  }

  it.each([
    ['Stay', STAY, ['a', 'b'], 0],
    ['Leave', LEAVE, ['a'], 1]
  ])('asks on Cmd+W, and does what %s says', async (_name, response, tabs, closed) => {
    await open(B)
    fake.response = response
    closeKey()
    expect(fake.boxes).toMatchObject([{ message: 'Leave b.com?' }])
    expect(tabIds()).toEqual(tabs)
    expect(state().closedCount['personal']).toBe(closed)
  })

  /** The page moves to another address. True when it may go. */
  const moves = (url: string): boolean => {
    const preventDefault = vi.fn()
    page(url).emit('will-prevent-unload', { preventDefault })
    return preventDefault.mock.calls.length > 0
  }

  it.each<[string, string, () => void]>([
    ['is behind another tab', A, () => undefined],
    ['is behind Home', B, () => ipc('home', true)],
    ['is in front while the user is in another app', B, () => (main().isFocused = () => false)],
    ['is moved by an agent', B, () => {
      server.shared.set('b', ['bot'])
      server.agents = [agent({ working: true })]
    }]
  ])('keeps a page that %s, with a notice and no box, and the user stays where they are', async (_name, url, set) => {
    await open()
    set()
    fake.response = LEAVE
    const { activeTabId, home } = state()
    expect(moves(url)).toBe(false)
    expect(fake.boxes).toEqual([])
    expect(notices().at(-1)[1]).toBe(`${new URL(url).host} has unsaved changes, so it did not move on`)
    expect(state()).toMatchObject({ activeTabId, home })
    // A close by the user still asks.
    page(url).unsaved = true
    ipc('close', url === A ? 'a' : 'b')
    expect(fake.boxes).toHaveLength(1)
  })

  it.each<[string, object, () => void]>([
    ['the user took the tab over', { working: true }, () => server.taken.add('b')],
    ['the agent only waits for an answer', { step: 'asking you a question', working: false }, () => undefined]
  ])('lets the user leave a shared page while %s', async (_name, work, set) => {
    await open()
    server.shared.set('b', ['bot'])
    server.agents = [agent(work)]
    set()
    fake.response = LEAVE
    expect(moves(B)).toBe(true)
    expect(fake.boxes).toMatchObject([{ message: 'Leave b.com?' }])
  })

  it.each<[string, () => void]>([
    ['Reload', () => ipc('reload', 'b')],
    ['Back', () => ipc('back', 'b')],
    ['Cmd+[', () => menuItem('Go', 'Back').click()],
    ['Reload in the right-click menu', () => {
      page(B).emit('context-menu', {}, { linkURL: '', selectionText: '', editFlags: {} })
      fake.menus.at(-1).find((item: any) => item.label === 'Reload').click()
    }],
    ['a typed address', () => ipc('navigate', 'b', 'c.com')]
  ])('asks for %s of the user also while an agent works in the tab, and only once', async (_name, act) => {
    await open()
    server.shared.set('b', ['bot'])
    server.agents = [agent({ working: true })]
    fake.response = STAY
    act()
    expect(moves(B)).toBe(false)
    expect(fake.boxes).toHaveLength(1)
    expect(moves(B)).toBe(false)
    expect(fake.boxes).toHaveLength(1)
  })

  it('does not count the time of an open box, so a second page still asks', async () => {
    await open()
    ipc('activate', 'a')
    ipc('home', true)
    ipc('reload', 'a')
    ipc('reload', 'b')
    const push = fake.boxes.push.bind(fake.boxes)
    // The user reads the first box for 5 seconds.
    fake.boxes.push = (box) => (vi.setSystemTime(Date.now() + 5000), push(box))
    fake.response = STAY
    moves(A)
    ipc('home', true)
    moves(B)
    expect(fake.boxes.map((box) => box.message)).toEqual(['Leave a.com?', 'Leave b.com?'])
  })

  it('forgets a reload of the user once the page had time to answer', async () => {
    await open()
    ipc('reload', 'a')
    vi.advanceTimersByTime(1500)
    expect(moves(A)).toBe(false)
    expect(fake.boxes).toEqual([])
  })

  it('brings a tab behind to the front before it asks', async () => {
    await open(A)
    ipc('home', true)
    fake.response = STAY
    ipc('close', 'a')
    expect(state()).toMatchObject({ activeTabId: 'a', home: false })
    expect(tabIds()).toEqual(['a', 'b'])
  })

  it('asks a page once while it has not answered', async () => {
    await open()
    const close = vi.fn()
    page(B).close = close
    closeKey()
    closeKey()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('closes a page that gives no answer after a short wait', async () => {
    await open()
    page(B).close = () => undefined
    closeKey()
    vi.advanceTimersByTime(1000)
    expect(tabIds()).toEqual(['a', 'b'])
    vi.advanceTimersByTime(500)
    expect(tabIds()).toEqual(['a'])
    expect(fake.boxes).toEqual([])
  })

  it('never asks for the tab of an agent', async () => {
    await open()
    const id = host().newTab('personal', C, 'bot')!
    page(C).unsaved = true
    ipc('home', true)
    ipc('close', id)
    expect(tabIds()).toEqual(['a', 'b'])
    expect(state()).toMatchObject({ activeTabId: 'b', home: true })
    expect(fake.boxes).toEqual([])
  })

  it('closes a tab that was falling asleep, in place of putting it to sleep', async () => {
    await open()
    const view = viewOn(A)
    const pending = view.webContents
    const close = pending.close
    pending.close = () => undefined
    vi.advanceTimersByTime(11 * 60_000)
    pending.close = close
    ipc('close', 'a')
    expect(tabIds()).toEqual(['b'])
  })

  it('does not put a tab to sleep while it closes', async () => {
    await open()
    const close = vi.fn()
    page(A).close = close
    // The sleep timer finds the tab idle 500 ms later, before the limit of the close.
    vi.advanceTimersByTime(10 * 60_000 - 500)
    ipc('close', 'a')
    vi.advanceTimersByTime(500)
    expect(close).toHaveBeenCalledTimes(1)
  })

  describe('in a group', () => {
    const closeGroup = async () => {
      ipc('group-menu', 'personal-main')
      fake.menus.at(-1)[0].click()
      await settle()
    }

    it('asks once, with the count, and Cancel keeps the pages with unsaved work', async () => {
      await open(A, B)
      const [first, second] = [page(A), page(B)]
      fake.response = 1
      await closeGroup()
      expect(fake.boxes).toMatchObject([{ detail: '2 tabs have unsaved changes.', defaultId: 1, cancelId: 1 }])
      expect([page(A), page(B)]).toEqual([first, second])
      expect(state().tabs.map((tab) => tab.sleeping)).toEqual([false, false])
    })

    it('shows the unsaved tab, and lets the others sleep on Cancel', async () => {
      await open(A)
      fake.response = 1
      await closeGroup()
      expect(state().activeTabId).toBe('a')
      expect(state().tabs.map((tab) => tab.sleeping)).toEqual([false, true])
    })

    it('closes every tab on the confirm, and Reopen brings them back', async () => {
      await open(A)
      fake.response = 0
      await closeGroup()
      expect(tabIds()).toEqual([])
      expect(state().closedCount['personal']).toBe(2)
    })

    it('asks about unsaved work second, before a space is deleted', async () => {
      await open(B)
      fake.response = 1
      answerAfterProbe(A, 0)
      ipc('space-delete', 'personal')
      await settle()
      expect(fake.boxes).toHaveLength(2)
      expect(fake.boxes[1].detail).toBe('1 tab has unsaved changes. This cannot be undone.')
      expect(tabIds()).toEqual(['a', 'b'])
      expect(state().activeTabId).toBe('b')
      expect(page(B)).toBeDefined()
    })

    it('touches no page when the space is kept', async () => {
      await open(B)
      const pages = [page(A), page(B)]
      fake.response = 0
      ipc('space-delete', 'personal')
      await settle()
      expect(pages.map((one) => one.destroyed)).toEqual([false, false])
    })

    it('touches no page on Cancel at the question about many tabs', async () => {
      await open(B)
      for (let n = 0; n < 4; n++) ipc('open', `${C}?n=${n}`, 'personal', 'personal-main', false)
      const pages = fake.views.map((view) => view.webContents).filter(Boolean)
      fake.response = 1
      await closeGroup()
      expect(fake.boxes).toHaveLength(1)
      expect(pages.filter((one) => one.destroyed)).toEqual([])
    })

    it('asks about many tabs first, then about unsaved work', async () => {
      await open(B)
      for (let n = 0; n < 4; n++) ipc('open', `${C}?n=${n}`, 'personal', 'personal-main', false)
      fake.response = 0
      answerAfterProbe(A, 1)
      await closeGroup()
      expect(fake.boxes.map((box) => box.detail)).toEqual([
        'Reopen can bring back only 5 of its 6 tabs.',
        '1 tab has unsaved changes.'
      ])
      expect(tabIds()).toHaveLength(6)
      expect(state().activeTabId).toBe('b')
    })
  })

  describe('a page in use', () => {
    const quit = async () => {
      menuItem('snowy', 'Quit snowy').click()
      await settle()
    }

    it.each([
      ['has sound', () => void (page(A).isCurrentlyAudible = () => true)],
      [
        'has an agent that waits',
        () => {
          server.shared.set('a', ['bot'])
          server.agents = [agent({ waiting: true })]
        }
      ]
    ])('is not closed by the check when it %s', async (_name, use) => {
      await open(B)
      use()
      const used = page(A)
      fake.response = 0
      await quit()
      expect(used.destroyed).toBe(false)
    })

    it('is not closed by the check while it records', async () => {
      await open(B)
      const { Recorder } = await import('./recorder')
      const spy = vi.spyOn(Recorder.prototype, 'state').mockReturnValue({ tabId: 'a', seconds: 1 })
      const used = page(A)
      fake.response = 0
      await quit()
      spy.mockRestore()
      expect(used.destroyed).toBe(false)
    })
  })

  describe('at Cmd+Q', () => {
    const quit = async () => {
      menuItem('snowy', 'Quit snowy').click()
      await settle()
    }

    it('asks once for all tabs, and quits only on Quit', async () => {
      await open(A, B)
      fake.response = 0
      await quit()
      expect(fake.boxes).toMatchObject([{ message: 'Quit with unsaved changes?', detail: '2 tabs have unsaved changes.' }])
      expect(fake.quits).toBe(0)
      fake.response = 1
      await quit()
      expect(fake.quits).toBe(1)
    })

    it('asks about a working agent first, and touches no page on Keep Working', async () => {
      await open(B)
      server.agents = [agent({ profiles: [], step: 'click' })]
      const pages = [page(A), page(B)]
      fake.response = 0
      await quit()
      expect(fake.boxes.map((box) => box.message)).toEqual(['bot may still be working. Quit anyway?'])
      expect(pages.map((one) => one.destroyed)).toEqual([false, false])
    })

    it('asks about unsaved work after a yes to the agent question', async () => {
      await open(B)
      server.agents = [agent({ profiles: [], step: 'click' })]
      fake.response = 1
      answerAfterProbe(A, 0)
      await quit()
      expect(fake.boxes.map((box) => box.message)).toEqual([
        'bot may still be working. Quit anyway?',
        'Quit with unsaved changes?'
      ])
      expect(fake.quits).toBe(0)
    })

    it('quits with no question when no tab of the user objects, and loads no page again', async () => {
      await open()
      host().newTab('personal', C, 'bot')
      page(C).unsaved = true
      const views = fake.views.length
      await quit()
      expect(fake.boxes).toEqual([])
      expect(fake.quits).toBe(1)
      expect(fake.views).toHaveLength(views)
    })

    it('does not wait for a page that gives no answer', async () => {
      await open()
      page(B).close = () => undefined
      await quit()
      expect(fake.quits).toBe(0)
      vi.advanceTimersByTime(1500)
      await settle()
      expect(fake.quits).toBe(1)
    })
  })

  describe('a page that gave the check no answer', () => {
    /** Tab a has unsaved work and b answers nothing. Cmd+Q, then Cancel. */
    async function unanswered() {
      await open(A)
      const silent = page(B)
      const close = silent.close
      silent.close = () => undefined
      fake.response = 0
      menuItem('snowy', 'Quit snowy').click()
      vi.advanceTimersByTime(1500)
      await settle()
      silent.close = close
      return silent
    }

    it('still reports a later crash', async () => {
      const silent = await unanswered()
      ipc('activate', 'b')
      silent.emit('render-process-gone', {}, { reason: 'crashed' })
      expect(state().problem).toMatchObject({ crashed: true })
    })

    it('can fall asleep later', async () => {
      const silent = await unanswered()
      vi.advanceTimersByTime(11 * 60_000)
      expect(silent.destroyed).toBe(true)
    })

    it('keeps its tab when it closes late', async () => {
      const silent = await unanswered()
      silent.close()
      expect(tabIds()).toEqual(['a', 'b'])
      expect(state().tabs[1]!.sleeping).toBe(true)
    })

    it('asks nothing when it objects late', async () => {
      const silent = await unanswered()
      silent.unsaved = true
      silent.close({ waitForBeforeUnload: true })
      expect(fake.boxes).toHaveLength(1)
      expect(silent.destroyed).toBe(false)
    })
  })

  describe('by the red window button', () => {
    it('asks, and Cancel keeps the window', async () => {
      await open(B)
      fake.response = 0
      main().close()
      await settle()
      expect(fake.boxes).toMatchObject([{ message: 'Quit with unsaved changes?' }])
      expect(main().destroyed).toBe(false)
      fake.response = 1
      main().close()
      await settle()
      expect(main().destroyed).toBe(true)
    })

    it('asks nothing at a logout', async () => {
      await open(B)
      fake.app.quit()
      expect(fake.boxes).toEqual([])
      expect(main().destroyed).toBe(true)
    })
  })

  it.each([
    ['the tab', false],
    ['Home', true]
  ])('gives back %s that was in front after Leave on a tab behind', async (_name, home) => {
    await open(A)
    if (home) ipc('home', true)
    fake.response = LEAVE
    ipc('close', 'a')
    expect(tabIds()).toEqual(['b'])
    expect(state()).toMatchObject({ activeTabId: 'b', home })
  })

  it('gives back a tab that is not the neighbour after Leave on a tab behind', async () => {
    await open(A)
    ipc('open', C, 'personal', 'personal-main', false)
    const front = state().activeTabId
    fake.response = LEAVE
    ipc('close', 'a')
    expect(state().activeTabId).toBe(front)
  })
})

describe('the activity log', () => {
  const entry = { at: 1, client: 'bot', session: '', tool: 'click', args: {}, ms: 2 }
  const foreign = (channel: string) => fake.ipc.get(channel)!({ sender: {} })

  beforeEach(async () => {
    await start()
    server.activity = Array.from({ length: 60 }, () => entry)
  })

  it('gives the newest 50, to the window only', () => {
    expect(ipc('activity')).toHaveLength(50)
    expect(foreign('activity')).toEqual([])
  })

  it('writes everything to a file only the user can read', async () => {
    fake.savePath = file('log.json')
    ipc('activity-save')
    await settle()
    expect(fake.boxes.at(-1).defaultPath).toMatch(/snowy-activity-\d{4}-\d{2}-\d{2}\.json$/)
    expect(JSON.parse(readFileSync(fake.savePath, 'utf8'))).toHaveLength(60)
    expect(statSync(fake.savePath).mode & 0o777).toBe(0o600)
  })

  it('writes nothing when the save box is cancelled', async () => {
    const before = readdirSync(dir)
    ipc('activity-save')
    await settle()
    expect(fake.boxes).toHaveLength(1)
    expect(readdirSync(dir)).toEqual(before)
  })

  it('opens no save box for another sender', async () => {
    foreign('activity-save')
    await settle()
    expect(fake.boxes).toEqual([])
  })

  it('says when the file cannot be written', async () => {
    fake.savePath = file('no-such-folder/log.json')
    ipc('activity-save')
    await settle()
    expect(notices().at(-1)?.[1]).toContain('Could not save the activity')
  })
})

describe('taking over a tab', () => {
  async function shownTab(): Promise<void> {
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
  }
  const key = () => menuItem('Agents', 'Take Over or Hand Back Tab')

  it('takes over and hands back with the shortcut and the button', async () => {
    server.shared.set('a', ['bot'])
    await shownTab()
    expect(key().accelerator).toBe('CmdOrCtrl+Shift+H')
    expect(state().control).toBe('agent')
    key().click()
    expect(server.taken.has('a')).toBe(true)
    ipc('takeover')
    expect(server.taken.has('a')).toBe(false)
  })

  it('says why it cannot take over', async () => {
    await shownTab()
    expect(state().control).toBeNull()
    ipc('takeover')
    ipc('home', true)
    ipc('takeover')
    expect(notices().map(([, text]: [string, string]) => text)).toEqual(['No agent uses this tab', 'Open the tab to take it over'])
  })

  it('opens the tab of a help card, takes it and gives it the keyboard', async () => {
    putTabs(saved('a', A), saved('b', B))
    await start()
    server.shared.set('a', ['bot'])
    server.questions = [{ id: 'q1', client: 'bot', text: 'Pay', options: ['Done', 'Decline'], askedAt: 0, tabId: 'a' }]
    fake.ipc.get('help-open')!({ sender: {} }, 'q1')
    ipc('help-open', 5)
    expect([state().home, server.taken.size]).toEqual([true, 0])
    ipc('help-open', 'q1')
    expect(state()).toMatchObject({ home: false, activeTabId: 'a', control: 'user' })
    expect(viewOn(A)!.webContents.focused).toBe(1)
  })

  it('tells the agent server when the tab closes', async () => {
    await shownTab()
    ipc('close', 'a')
    expect(server.closed).toEqual(['a'])
  })

  it('saves a download in a taken agent tab as the user\'s own', async () => {
    await start()
    const id = host().newTab('personal', B, 'bot')!
    const page = viewOn(B)!.webContents
    const download = () => {
      const item = new FakeDownload(A, 'a.zip')
      page.session.emit('will-download', {}, item, page)
      return item.path
    }
    page.emit('did-navigate', {}, B)
    const first = download()
    server.shared.set(id, ['bot'])
    ipc('activate', id)
    ipc('takeover')
    expect([first, download()]).toEqual([join(dir, 'downloads/snowy/bot/a.zip'), join(dir, 'downloads/a.zip')])
  })
})

describe('the address of a link under the mouse', () => {
  const LINK = 'https://c.com/one'
  const box = () => fake.windows.find((window) => window.file.endsWith('link-status.html'))
  const drawn = () => box().webContents.sent.at(-1)[1]
  const hover = (page: any, url = LINK) => page.emit('update-target-url', {}, url)

  async function onPage() {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    return viewOn(A)!.webContents
  }

  async function pointing() {
    const page = await onPage()
    hover(page)
    vi.advanceTimersByTime(150)
    box().webContents.emit('did-finish-load')
    return page
  }

  it('shows it at the bottom left of the page, after a short delay', async () => {
    const page = await onPage()
    hover(page)
    vi.advanceTimersByTime(149)
    expect(box()).toBeUndefined()
    vi.advanceTimersByTime(1)
    box().webContents.emit('did-finish-load')
    expect(box().isVisible()).toBe(true)
    expect(box().options.focusable).toBe(false)
    expect(box().bounds).toEqual({ x: 248, y: 766, width: 512, height: 26 })
    expect(drawn()).toMatchObject({ site: 'https://c.com', rest: '/one', right: false })
  })

  it('shows nothing when the mouse only passes over a link', async () => {
    const page = await onPage()
    hover(page)
    hover(page, '')
    vi.advanceTimersByTime(1000)
    expect(box()).toBeUndefined()
  })

  it('goes when a video fills the screen, and stays away, also in a window already in full screen', async () => {
    const page = await pointing()
    // The window raises no event then, so nothing else hides the box.
    main().fullScreen = true
    page.emit('enter-html-full-screen')
    expect(box().isVisible()).toBe(false)
    hover(page)
    vi.advanceTimersByTime(1000)
    expect(box().isVisible()).toBe(false)
  })

  it('stays from one link to the next, and hides soon after the last', async () => {
    const page = await pointing()
    hover(page, '')
    vi.advanceTimersByTime(100)
    hover(page, 'https://c.com/two')
    vi.advanceTimersByTime(1000)
    expect(box().isVisible()).toBe(true)
    expect(drawn().rest).toBe('/two')
    hover(page, '')
    vi.advanceTimersByTime(249)
    expect(box().isVisible()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(box().isVisible()).toBe(false)
  })

  it.each<[string, (page: any) => void]>([
    ['another tab comes to the front', () => ipc('activate', 'b')],
    ['Home opens', () => ipc('home', true)],
    ['Devices opens', () => ipc('devices-open', true)],
    ['the sidebar hides and the page moves', () => ipc('sidebar', false)],
    ['the page goes to another address', (page) => page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })],
    ['the window moves', () => main().emit('move')],
    ['the window goes to full screen', () => main().emit('enter-full-screen')],
    ['the window hides', () => main().hide()],
    ['the process of the page ends', (page) => page.emit('render-process-gone', {}, { reason: 'crashed' })]
  ])('takes it away at once when %s', async (_name, change) => {
    const page = await pointing()
    change(page)
    expect(box().isVisible()).toBe(false)
  })

  it('keeps it when only a frame of the page loads', async () => {
    const page = await pointing()
    page.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
    expect(box().isVisible()).toBe(true)
  })

  it('never shows for the tab of an agent, also while the user watches it', async () => {
    await onPage()
    ipc('activate', host().newTab('personal', LINK, 'bot'))
    hover(viewOn(LINK)!.webContents)
    vi.advanceTimersByTime(1000)
    expect(box()).toBeUndefined()
  })

  it('never shows for a page behind, or under Home', async () => {
    const page = await onPage()
    ipc('activate', 'b')
    hover(page)
    ipc('home', true)
    hover(viewOn(B)!.webContents)
    vi.advanceTimersByTime(1000)
    expect(box()).toBeUndefined()
  })

  it('does not show over a window that is hidden', async () => {
    const page = await onPage()
    main().hide()
    hover(page)
    vi.advanceTimersByTime(1000)
    expect(box()).toBeUndefined()
  })

  it('does not come up over another app while snowy is in the background', async () => {
    const page = await onPage()
    main().focused = false
    hover(page)
    vi.advanceTimersByTime(1000)
    expect(box()).toBeUndefined()
  })

  it('does not come up when snowy goes to the background during the delay', async () => {
    const page = await onPage()
    hover(page)
    main().focused = false
    vi.advanceTimersByTime(1000)
    expect(box()).toBeUndefined()
  })

  it('goes when another app comes to the front', async () => {
    await pointing()
    main().emit('blur')
    expect(box().isVisible()).toBe(false)
  })

  it('stands at the right while the pointer is at the bottom left', async () => {
    const page = await onPage()
    fake.cursor = { x: 300, y: 780 }
    hover(page)
    vi.advanceTimersByTime(150)
    box().webContents.emit('did-finish-load')
    expect(box().bounds.x).toBe(760)
    expect(drawn().right).toBe(true)
    page.emit('before-mouse-event', {}, { type: 'mouseMove', x: 500, y: 300 })
    expect(box().bounds.x).toBe(248)
    page.emit('before-mouse-event', {}, { type: 'mouseMove', x: 40, y: 720 })
    expect(box().bounds.x).toBe(760)
  })

  it('stops watching the mouse when the box is gone, and uses one window for every tab', async () => {
    const page = await pointing()
    ipc('activate', 'b')
    expect(page.listenerCount('before-mouse-event')).toBe(0)
    hover(viewOn(B)!.webContents)
    vi.advanceTimersByTime(150)
    expect(fake.windows.filter((window) => window.file.endsWith('link-status.html'))).toHaveLength(1)
    expect(box().isVisible()).toBe(true)
  })
})

describe('find in page', () => {
  const press = (label: string) => menuItem('View', label).click()
  const count = (page: any, requestId: number, at: number, of: number, finalUpdate = true) =>
    page.emit('found-in-page', {}, { requestId, activeMatchOrdinal: at, matches: of, finalUpdate })

  async function searching() {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    press('Find in Page')
    ipc('find', 'cat')
    return viewOn(A)!.webContents
  }

  it('starts a search for new text, goes on with it, and starts again after a navigation', async () => {
    const page = await searching()
    press('Find Next')
    ipc('find-step', false)
    page.emit('did-navigate', {}, B)
    press('Find Next')
    expect(page.finds).toEqual([
      { text: 'cat', forward: true, findNext: true },
      { text: 'cat', forward: true, findNext: false },
      { text: 'cat', forward: false, findNext: false },
      { text: 'cat', forward: true, findNext: true }
    ])
  })

  it('shows the count of the last text only', async () => {
    const page = await searching()
    ipc('find', 'cats')
    count(page, 1, 1, 9)
    count(page, 2, 1, 1, false)
    expect(state().find).toMatchObject({ of: null })
    count(page, 2, 1, 4)
    expect(state().find).toMatchObject({ at: 1, of: 4 })
    ipc('find', '')
    expect(state().find).toMatchObject({ of: null })
    expect(page.finds.at(-1)).toBe('clearSelection')
  })

  it('closes on Esc and gives the page the keyboard, with the match still selected', async () => {
    const page = await searching()
    const before = page.focused
    ipc('find-close')
    expect([state().find, page.finds.at(-1), page.focused]).toEqual([null, 'keepSelection', before + 1])
  })

  it.each([
    ['another tab', () => ipc('activate', 'b')],
    ['Home', () => ipc('home', true)],
    ['the closed tab', () => ipc('close', 'a')]
  ])('closes when the user goes to %s', async (_what, go) => {
    await searching()
    go()
    expect(state().find).toBeNull()
  })

  it('says why nothing opens on Home', async () => {
    await start()
    press('Find in Page')
    expect(state().find).toBeNull()
    expect(notices().at(-1)[1]).toBe('Open a tab to search it')
  })
})

describe('the list under the address field', () => {
  const rows = [{ id: 'typed', label: 'Search for "b"', hint: 'Search', icon: 'search' }]
  const anchor = { x: 340, y: 46, width: 500 }
  const popup = () => fake.windows.find((window) => window.file.endsWith('suggestions.html'))
  const fromList = (channel: string, ...args: unknown[]) => fake.ipc.get(channel)!({ sender: popup().webContents }, ...args)
  const events = () => main().webContents.sent.filter(([channel]: [string]) => channel === 'suggestions:event').map(([, event]: [string, unknown]) => event)
  const listData = () => popup().webContents.sent.filter(([channel]: [string]) => channel === 'suggestions:data').map(([, data]: [string, any]) => data)

  async function shownList() {
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    ipc('suggestions:show', rows, 0, anchor)
    await settle()
    fromList('suggestions:drawn', 100)
  }

  it('gives the window UI the matches of the space in front, and no other page', async () => {
    put('bookmarks.json', { version: 1, bookmarks: [{ title: 'Bee', url: B, folder: [] }] })
    put('history.json', {
      version: 1,
      history: [
        { url: 'https://c.com/bee', title: 'Bee log', profileId: 'personal' },
        { url: 'https://d.com/bee', title: 'Bee at work', profileId: 'work' }
      ]
    })
    await start()
    const found = await ipc('suggestions:search', 'bee')
    expect(found.bookmarks.map((bookmark: { url: string }) => bookmark.url)).toEqual([B])
    expect(found.history.map((visit: { url: string }) => visit.url)).toEqual(['https://c.com/bee'])
    const id = host().newTab('personal', A, 'bot')!
    const sender = viewOn(A).webContents
    expect(id).toBeTruthy()
    expect(await fake.ipc.get('suggestions:search')!({ sender }, 'bee')).toEqual({ bookmarks: [], history: [] })
  })

  it('is a window that cannot take focus, gets its lines by message and shows once they are drawn', async () => {
    putTabs(saved('a', A))
    await start()
    ipc('suggestions:show', rows, 0, anchor)
    await settle()
    expect(popup().options).toMatchObject({ focusable: false, show: false, parent: main() })
    expect(popup().query).toBeUndefined()
    expect(popup().visible).toBe(false)
    expect(listData().at(-1)).toMatchObject({ rows, selected: 0 })
    fromList('suggestions:drawn', 100)
    expect(popup().visible).toBe(true)
    expect(popup().bounds).toEqual({ x: 330, y: 44, width: 520, height: 100 })
    expect(popup().webContents.focused).toBe(0)
  })

  it('keeps one window, and empties it before it hides', async () => {
    await shownList()
    const first = popup()
    ipc('suggestions:hide')
    expect(first.visible).toBe(false)
    expect(listData().at(-1).rows).toEqual([])
    ipc('suggestions:show', rows, 0, anchor)
    expect(popup().visible).toBe(false)
    fromList('suggestions:drawn', 100)
    expect(popup()).toBe(first)
    expect(first.visible).toBe(true)
    expect(fake.windows.filter((window) => window.file.endsWith('suggestions.html'))).toHaveLength(1)
  })

  it('stays closed when the field closed it before it was drawn', async () => {
    putTabs(saved('a', A))
    await start()
    ipc('suggestions:show', rows, 0, anchor)
    await settle()
    ipc('suggestions:hide')
    fromList('suggestions:drawn', 100)
    expect(popup().visible).toBe(false)
  })

  it('stays inside a narrow window and above its bottom edge', async () => {
    await shownList()
    ipc('suggestions:show', rows, 0, { x: 1100, y: 46, width: 100 })
    fromList('suggestions:drawn', 2000)
    expect(popup().bounds).toEqual({ x: 840, y: 44, width: 440, height: 756 })
  })

  it.each([
    ['a click in the page', () => viewOn(A).webContents.emit('focus')],
    ['the window losing the keyboard', () => main().emit('blur')],
    ['the window hiding', () => main().emit('hide')]
  ])('closes on %s, and tells the field', async (_name, happens) => {
    await shownList()
    happens()
    expect(popup().visible).toBe(false)
    expect(events()).toEqual([{ type: 'closed' }])
  })

  it('stays open when the page of an agent tab behind takes its own focus', async () => {
    await shownList()
    host().newTab('personal', B, 'bot')
    viewOn(B).webContents.emit('focus')
    expect(popup().visible).toBe(true)
  })

  it('passes on the pointer and a click of the list, and nothing from another page', async () => {
    await shownList()
    const sender = viewOn(A).webContents
    fake.ipc.get('suggestions:pick')!({ sender }, 'typed', false)
    fake.ipc.get('suggestions:hide')!({ sender })
    fromList('suggestions:pick', 1, false)
    expect(events()).toEqual([])
    expect(popup().visible).toBe(true)
    fromList('suggestions:hover', 'tab:a')
    fromList('suggestions:pick', 'typed', true)
    expect(events()).toEqual([
      { type: 'hover', id: 'tab:a' },
      { type: 'pick', id: 'typed', newTab: true }
    ])
  })

  it('takes no list from a web page, and none that is not a list of lines', async () => {
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    fake.ipc.get('suggestions:show')!({ sender: viewOn(A).webContents }, rows, 0, anchor)
    ipc('suggestions:show', [{ label: 'x' }], 0, anchor)
    ipc('suggestions:show', rows, 0, { x: 1, y: 2 })
    await settle()
    expect(popup()).toBeUndefined()
  })
})

describe('page zoom', () => {
  const press = (label: string) => menuItem('View', label).click()

  async function shown() {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    return viewOn(A)!.webContents
  }

  it.each([
    ['Zoom In', [110, 125, 150, 175, 200, 250, 300, 400, 500, 500]],
    ['Zoom Out', [90, 80, 75, 67, 50, 33, 25, 25]]
  ])('%s goes through the steps of Chrome and stops at the limit', async (label, steps) => {
    await shown()
    const seen = steps.map(() => {
      press(label)
      return state().zoom
    })
    expect(seen).toEqual(steps)
    press('Actual Size')
    expect(state().zoom).toBe(100)
  })

  // Half a zoom level, which an earlier snowy saved for a site, shows as 110%.
  it.each([
    ['Zoom In', 125],
    ['Zoom Out', 100]
  ])('%s from a saved level next to a step changes what the user sees', async (label, percent) => {
    const page = await shown()
    page.setZoomLevel(0.5)
    press(label)
    expect(state().zoom).toBe(percent)
  })

  it('shows the zoom of the tab in front, and 100 over Home, which zooms by itself', async () => {
    const page = await shown()
    press('Zoom In')
    ipc('activate', 'b')
    expect(state().zoom).toBe(100)
    ipc('activate', 'a')
    expect(state().zoom).toBe(110)
    ipc('home', true)
    expect(state().zoom).toBe(100)
    press('Zoom In')
    expect([main().webContents.getZoomLevel(), page.getZoomFactor()]).toEqual([expect.closeTo(0.5), 1.1])
  })

  it('sets the page to its actual size for the window only', async () => {
    const page = await shown()
    press('Zoom In')
    fake.ipc.get('zoom-reset')!({ sender: page })
    expect(page.getZoomFactor()).toBe(1.1)
    ipc('zoom-reset')
    expect(page.getZoomFactor()).toBe(1)
  })

  it('gives the keyboard to the page after a reset, because the button goes away', async () => {
    const page = await shown()
    press('Zoom In')
    const before = page.focused
    ipc('zoom-reset')
    expect(page.focused).toBe(before + 1)
  })

  it('leaves the page behind the error page alone, and the window too', async () => {
    const page = await shown()
    press('Zoom In')
    page.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', A, true)
    expect(state().zoom).toBe(100)
    press('Zoom In')
    press('Actual Size')
    expect([page.getZoomFactor(), main().webContents.getZoomLevel()]).toEqual([1.1, 0])
  })

  it('tells the window after a load that changed only the zoom', async () => {
    const page = await shown()
    page.emit('did-navigate', {}, A, 200)
    vi.advanceTimersByTime(100)
    // Chromium takes the zoom of the host at the load, with no event of its own.
    page.zoomFactor = 1.5
    page.emit('did-navigate', {}, A, 200)
    vi.advanceTimersByTime(100)
    const states = main().webContents.sent.filter(([channel]: [string]) => channel === 'state')
    expect(states.at(-1)[1].zoom).toBe(150)
  })
})

describe('tab and address shortcuts', () => {
  const press = (label: string) => menuItem('Go', label).click()

  /** Three tabs of one space in two groups, and one of another space. `c` is last in the sidebar, but not in the list. */
  async function openTabs(activeTabId = 'a') {
    put('tabs.json', {
      version: 1,
      groups: [{ id: 'g2', profileId: 'personal', name: 'Later' }],
      tabs: [saved('a', A), { ...saved('c', 'https://c.com/'), groupId: 'g2' }, saved('b', B), saved('w', 'https://w.com/', 'work')],
      activeTabId
    })
    await start()
  }

  it('goes round the tabs of the space in the order of the sidebar', async () => {
    await openTabs()
    const seen = ['Next Tab', 'Next Tab', 'Next Tab', 'Previous Tab'].map((label) => {
      press(label)
      return state().activeTabId
    })
    expect(seen).toEqual(['b', 'c', 'a', 'c'])
    expect(state().home).toBe(false)
  })

  it('opens a tab by its place, 9 for the last one, and does nothing for a place with no tab', async () => {
    await openTabs()
    const seen = [2, 9, 5, 1].map((n) => {
      press(`Tab ${n}`)
      return state().activeTabId
    })
    expect(seen).toEqual(['b', 'c', 'c', 'a'])
  })

  it('Cmd+L closes the find bar and gives the window the keyboard', async () => {
    await openTabs()
    ipc('activate', 'a')
    menuItem('View', 'Find in Page').click()
    const before = main().webContents.focused
    menuItem('File', 'Open Address').click()
    expect(state()).toMatchObject({ find: null, addressFocus: 1 })
    expect(main().webContents.focused).toBe(before + 1)
  })

  it('Cmd+P prints the page on screen, and nothing behind Home', async () => {
    await openTabs()
    ipc('activate', 'a')
    const print = () => menuItem('File', 'Print...').click()
    print()
    ipc('home', true)
    print()
    expect(viewOn(A).webContents.prints).toBe(1)
    expect(main().webContents.prints).toBe(0)
  })

  it('opens a link from the right-click menu next to its page, and shows no menu for a page behind another', async () => {
    await openTabs()
    ipc('activate', 'a')
    const rightClick = (url: string) =>
      viewOn(url).webContents.emit('context-menu', {}, { linkURL: 'https://link.test/', selectionText: '', editFlags: {} })
    rightClick(A)
    fake.menus.at(-1).find((item: any) => item.label === 'Open link in new tab').click()
    const { tabs, activeTabId } = state()
    expect(tabs.find((tab) => tab.id === activeTabId)).toMatchObject({ url: 'https://link.test/', profileId: 'personal', owner: null })
    const shown = fake.menus.length
    rightClick(A)
    expect(fake.menus).toHaveLength(shown)
  })

  it('opens a link to a part of the same page in a new tab, not in the tab it is on', async () => {
    await openTabs()
    ipc('activate', 'a')
    const before = state().tabs.length
    viewOn(A).webContents.emit('context-menu', {}, { linkURL: `${A}#install`, selectionText: '', editFlags: {} })
    fake.menus.at(-1).find((item: any) => item.label === 'Open link in new tab').click()
    expect(state().tabs).toHaveLength(before + 1)
    expect(state().tabs.find((tab) => tab.id === state().activeTabId)?.url).toBe(`${A}#install`)
  })

  it('Cmd+W closes nothing that Home or Devices hides', async () => {
    await openTabs()
    ipc('activate', 'a')
    const before = state().tabs
    for (const cover of ['home', 'devices-open']) {
      ipc(cover, true)
      menuItem('File', 'Close Tab').click()
      expect(state().tabs).toEqual(before)
      ipc(cover, false)
    }
    menuItem('File', 'Close Tab').click()
    expect(state().tabs).toHaveLength(before.length - 1)
  })

  it('says when it does not open a typed address', async () => {
    await openTabs()
    ipc('navigate', 'a', 'ftp://a.com')
    ipc('open', 'ftp://a.com', 'personal', 'personal-main', false)
    ipc('navigate', 'a', '  ')
    expect(notices().map(([, text]: [string, string]) => text)).toEqual(Array(2).fill('snowy cannot open this address'))
  })
})

describe('a page that does not respond', () => {
  const onScreen = (view: any) => view.bounds.x >= 0
  const killed = (page: any) => page.emit('render-process-gone', {}, { reason: 'killed' })
  const later = async (ms: number) => {
    vi.advanceTimersByTime(ms)
    await settle()
  }

  async function shown() {
    putTabs(saved('b', B), saved('a', A))
    await start()
    ipc('activate', 'a')
    const view = viewOn(A)!
    return { view, page: view.webContents }
  }

  it('asks in the place of the page, with no box, and takes the question back when it answers', async () => {
    const { view, page } = await shown()
    page.emit('unresponsive')
    expect(state().problem).toMatchObject({ hung: true, crashed: false })
    expect(onScreen(view)).toBe(false)
    expect(fake.boxes).toEqual([])
    page.emit('responsive')
    expect([state().problem, onScreen(view)]).toEqual([null, true])
  })

  it('asks about a tab behind only when the user is on it', async () => {
    const { view, page } = await shown()
    ipc('activate', 'b')
    page.emit('unresponsive')
    expect(state().problem).toBeNull()
    expect(onScreen(viewOn(B))).toBe(true)
    ipc('activate', 'a')
    expect(state().problem).toMatchObject({ hung: true })
    expect(onScreen(view)).toBe(false)
  })

  it('leaves the tab of the user alone while an agent tab hangs', async () => {
    const { view } = await shown()
    host().newTab('personal', 'https://c.com/', 'bot')
    const page = viewOn('https://c.com/').webContents
    page.emit('unresponsive')
    expect(state().problem).toBeNull()
    expect(onScreen(view)).toBe(true)
    expect(page.focused).toBe(0)
  })

  it('shows the page on Wait, and asks again only after a good while', async () => {
    const { view, page } = await shown()
    page.emit('unresponsive')
    const before = page.focused
    ipc('page-wait', 'a')
    expect([state().problem, onScreen(view), page.focused]).toEqual([null, true, before + 1])
    // More input on a page that still hangs.
    page.emit('unresponsive')
    await later(29_000)
    expect(state().problem).toBeNull()
    await later(1_000)
    expect(state().problem).toMatchObject({ hung: true })
    expect(onScreen(view)).toBe(false)
  })

  it('asks no more when the page answers during the wait, and at once when it hangs again', async () => {
    const { page } = await shown()
    page.emit('unresponsive')
    ipc('page-wait', 'a')
    page.emit('responsive')
    await later(60_000)
    expect(state().problem).toBeNull()
    page.emit('unresponsive')
    expect(state().problem).toMatchObject({ hung: true })
  })

  it('asks nothing after a wait when the tab is closed', async () => {
    const { page } = await shown()
    page.emit('unresponsive')
    ipc('page-wait', 'a')
    ipc('close', 'a')
    await later(60_000)
    expect(state().tabs.map((tab) => tab.id)).toEqual(['b'])
    expect(state().problem).toBeNull()
  })

  it.each([
    ['the button', () => ipc('reload', 'a')],
    ['Cmd+R', () => menuItem('View', 'Reload').click()],
    ['Force Reload', () => menuItem('View', 'Force Reload').click()]
  ])('reloads with a new process from %s, with no crash screen', async (_name, press) => {
    const { view, page } = await shown()
    page.emit('unresponsive')
    press()
    expect([page.crashes, page.reloads, state().problem, onScreen(view)]).toEqual([1, 0, null, true])
    killed(page)
    expect(state().problem).toBeNull()
    await settle()
    expect(page.reloads).toBe(1)
  })

  it('ends the process for a reload during the wait, and asks nothing after it', async () => {
    const { page } = await shown()
    page.emit('unresponsive')
    ipc('page-wait', 'a')
    ipc('reload', 'a')
    killed(page)
    await later(60_000)
    expect([page.crashes, state().problem]).toEqual([1, null])
  })

  it('reloads with a new process from Reload in the tab menu', async () => {
    const { page } = await shown()
    page.emit('unresponsive')
    ipc('tab-menu', 'a')
    fake.menus.at(-1).find((item: any) => item.label === 'Reload').click()
    expect([page.crashes, page.reloads, state().problem]).toEqual([1, 0, null])
    killed(page)
    await settle()
    expect(page.reloads).toBe(1)
  })

  it('keeps the name and password of an address out of the question', async () => {
    const { page } = await shown()
    page.emit('did-navigate', {}, 'https://me:secret@a.com/', 200)
    page.getURL = () => 'https://me:secret@a.com/'
    page.emit('unresponsive')
    expect(state().problem).toMatchObject({ hung: true, url: 'https://a.com/' })
  })

  it('reloads a page that answers as before', async () => {
    const { page } = await shown()
    page.emit('unresponsive')
    page.emit('responsive')
    ipc('reload', 'a')
    expect([page.crashes, page.reloads]).toEqual([0, 1])
  })

  it('says that a page crashed when snowy did not end it', async () => {
    const { page } = await shown()
    page.emit('unresponsive')
    killed(page)
    expect(state().problem).toMatchObject({ code: 'killed', crashed: true })
    expect(state().problem!.hung).toBeUndefined()
    await settle()
    expect(page.reloads).toBe(0)
  })

  it('loads the address again for a page that reload() does not load', async () => {
    const { page } = await shown()
    page.fromForm = true
    page.emit('unresponsive')
    ipc('reload', 'a')
    killed(page)
    await settle()
    expect(page.loaded).toEqual([A, A])
  })

  it('loads a page once when reload() does load it', async () => {
    const { page } = await shown()
    page.emit('unresponsive')
    ipc('reload', 'a')
    killed(page)
    await settle()
    expect([page.reloads, page.loaded]).toEqual([1, [A]])
  })

  describe.each([
    ['another page',(page: any) => page.emit('did-navigate', {}, 'https://c.com/', 200)],
    ['a failed load', (page: any) => page.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://c.com/', true)]
  ])('after a move to %s', (_name, move) => {
    async function moved() {
      const { page } = await shown()
      page.emit('unresponsive')
      ipc('page-wait', 'a')
      move(page)
      return page
    }

    it('asks nothing about the old page', async () => {
      await moved()
      await later(30_000)
      expect(state().problem?.hung).toBeUndefined()
    })

    it('reloads without ending the process', async () => {
      const page = await moved()
      ipc('reload', 'a')
      expect([page.crashes, page.reloads]).toEqual([0, 1])
    })
  })

  it('asks when the next page hangs', async () => {
    const { page } = await shown()
    page.emit('unresponsive')
    ipc('page-wait', 'a')
    page.emit('did-navigate', {}, 'https://c.com/', 200)
    page.emit('unresponsive')
    expect(state().problem).toMatchObject({ hung: true })
  })

  it('keeps the screen of a failed load', async () => {
    const { page } = await shown()
    page.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', A, true)
    page.emit('unresponsive')
    expect(state().problem).toMatchObject({ code: 'ERR_NAME_NOT_RESOLVED' })
    page.emit('responsive')
    expect(state().problem).toMatchObject({ code: 'ERR_NAME_NOT_RESOLVED' })
  })
})

describe('a page that did not load', () => {
  const X = 'https://down.example/x'
  const fail = (page: any, url: string, name = 'ERR_NAME_NOT_RESOLVED', isMainFrame = true) =>
    page.emit('did-fail-load', {}, -105, name, url, isMainFrame)
  const onScreen = (view: any) => view.bounds.x >= 0

  async function shown() {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    const view = viewOn(A)!
    return { view, page: view.webContents }
  }

  it('gives the reason and the address that failed, and makes room for it', async () => {
    const { view, page } = await shown()
    fail(page, X)
    expect(state()).toMatchObject({ problem: { code: 'ERR_NAME_NOT_RESOLVED', url: X, crashed: false } })
    expect(state().tabs[0]).toMatchObject({ url: X, title: '', favicon: null })
    expect(onScreen(view)).toBe(false)
  })

  it('shows the page again once it loads, and gives each failure its own id', async () => {
    const { view, page } = await shown()
    fail(page, X)
    const first = state().problem!.id
    fail(page, X)
    expect(state().problem!.id).not.toBe(first)
    page.emit('did-navigate', {}, X)
    expect([state().problem, onScreen(view)]).toEqual([null, true])
  })

  it('says nothing about a frame in the page, and nothing on another tab', async () => {
    const { page } = await shown()
    fail(page, X, 'ERR_CONNECTION_REFUSED', false)
    expect(state().problem).toBeNull()
    fail(page, X)
    ipc('activate', 'b')
    expect(state().problem).toBeNull()
    ipc('activate', 'a')
    expect(state().problem).toMatchObject({ url: X })
  })

  it('tells a crash from a page that closed', async () => {
    const { page } = await shown()
    page.emit('render-process-gone', {}, { reason: 'clean-exit' })
    expect(state().problem).toBeNull()
    page.emit('render-process-gone', {}, { reason: 'oom' })
    expect(state().problem).toMatchObject({ code: 'oom', url: A, crashed: true })
    expect(state().tabs[0]!.url).toBe(A)
  })
})

describe('an address with a name and password', () => {
  const FULL = 'http://ada:fake-pass@a.test/staging'
  const CLEAN = 'http://a.test/staging'
  const onDisk = () => readFileSync(file('tabs.json'), 'utf8')
  /** All that the window and the disk hold, after the saver's delay. */
  const kept = () => {
    vi.advanceTimersByTime(2000)
    return JSON.stringify([state(), main().webContents.sent, onDisk(), host().tabs(state().tabs.map((tab) => tab.id))])
  }
  async function opened(): Promise<any> {
    putTabs(saved('b', B))
    await start()
    ipc('open', FULL, 'personal', 'personal-main', false)
    await settle()
    return viewOn(FULL)!.webContents
  }

  it('loads the page with them, and keeps them out of the state and tabs.json', async () => {
    const page = await opened()
    expect(page.loaded).toEqual([FULL])
    page.emit('did-navigate', {}, FULL, 200)
    expect(state().tabs.at(-1)?.url).toBe(CLEAN)
    expect(kept()).not.toContain('fake-pass')
  })

  it('takes them from the address bar of a tab that is open', async () => {
    putTabs(saved('b', B))
    await start()
    ipc('activate', 'b')
    ipc('navigate', 'b', FULL)
    const page = viewOn(FULL)!.webContents
    page.emit('did-navigate', {}, FULL, 200)
    expect(kept()).not.toContain('fake-pass')
  })

  it('keeps them out of the problem of a page that did not load', async () => {
    const page = await opened()
    page.emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', FULL, true)
    expect(state().problem?.url).toBe(CLEAN)
    expect(kept()).not.toContain('fake-pass')
  })

  it('wakes a sleeping tab with the history Chromium had, so it stays signed in', async () => {
    const page = await opened()
    page.emit('did-navigate', {}, FULL, 200)
    const id = state().activeTabId
    ipc('activate', 'b')
    vi.advanceTimersByTime(11 * 60_000)
    expect(page.destroyed).toBe(true)
    ipc('activate', id)
    await settle()
    expect(fake.views.at(-1).webContents.loaded).toEqual([FULL])
    expect(kept()).not.toContain('fake-pass')
  })

  it('reopens a closed tab without them', async () => {
    await opened()
    ipc('close', state().activeTabId)
    ipc('reopen', 'personal', 1)
    await settle()
    expect(fake.views.at(-1).webContents.loaded).toEqual([CLEAN])
  })

  it('drops them from a tabs.json that has them, at a restart', async () => {
    putTabs(saved('a', FULL))
    await start()
    ipc('activate', 'a')
    await settle()
    expect(viewOn(CLEAN)!.webContents.loaded).toEqual([CLEAN])
    expect(kept()).not.toContain('fake-pass')
  })
})

describe('history', () => {
  const C = 'https://c.com/'
  const visit = (url: string, profileId = 'personal') => ({ url, title: '', profileId })
  const putHistory = (...history: ReturnType<typeof visit>[]) => put('history.json', { version: 1, history })
  const onDisk = (): { url: string; title: string }[] =>
    existsSync(file('history.json')) ? JSON.parse(readFileSync(file('history.json'), 'utf8')).history : []
  /** The recorded addresses, after the saver's delay. */
  const recorded = () => {
    vi.advanceTimersByTime(5000)
    return onDisk().map((entry) => entry.url)
  }
  const go = (page: any, url: string, status = 200) => {
    page.loaded.push(url)
    page.emit('did-navigate', {}, url, status)
  }
  const push = (page: any, url: string) => {
    page.loaded.push(url)
    page.emit('did-navigate-in-page', {}, url, true)
  }
  const replace = (page: any, url: string) => {
    page.loaded[page.loaded.length - 1] = url
    page.emit('did-navigate-in-page', {}, url, true)
  }
  const title = (page: any, text: string, explicitSet = true) => page.emit('page-title-updated', {}, text, explicitSet)
  async function shown(): Promise<any> {
    putTabs(saved('a', A))
    await start()
    ipc('activate', 'a')
    return viewOn(A).webContents
  }
  const search = (query: string, sender?: unknown) => {
    const bar = () => fake.windows.find((window) => window.file.endsWith('palette.html'))
    if (!bar()) menuItem('File', 'Command Bar').click()
    return fake.ipc.get('palette:search')!({ sender: sender ?? bar().webContents }, query)
  }
  const found = (query: string): string[] => search(query).history.map((entry: { url: string }) => entry.url)
  const clear = async (response = 1) => {
    fake.response = response
    menuItem('Go', 'Clear History...').click()
    await settle()
  }

  it('records a page of the user, and names it with a title that comes later', async () => {
    const page = await shown()
    go(page, B)
    title(page, 'b.com', false)
    expect(recorded()).toEqual([B])
    expect(onDisk()[0]?.title).toBe('')
    title(page, 'Page B')
    recorded()
    expect(onDisk()).toEqual([{ url: B, title: 'Page B', profileId: 'personal', at: expect.any(Number) }])
  })

  it('keeps the title of a page on the next visit, when Chromium has only the address for it', async () => {
    const page = await shown()
    go(page, B)
    title(page, 'Page B')
    page.navigationHistory.getEntryAtIndex = (index: number) => ({ url: page.loaded[index], title: 'b.com' })
    go(page, B)
    recorded()
    expect(onDisk()[0]?.title).toBe('Page B')
  })

  it('does not name a page with the title of another one', async () => {
    const page = await shown()
    go(page, B)
    page.loaded.push(C)
    title(page, 'Page C')
    recorded()
    expect(onDisk()[0]?.title).toBe('')
  })

  it('records nothing of an agent tab, also after a take over', async () => {
    await shown()
    const id = host().newTab('personal', B, 'bot')!
    const page = viewOn(B).webContents
    page.emit('did-navigate', {}, B, 200)
    server.shared.set(id, ['bot'])
    server.taken.add(id)
    go(page, C)
    push(page, `${C}next`)
    expect(recorded()).toEqual([])
  })

  it('records nothing of a tab an agent can use, and records it again after a take over', async () => {
    const page = await shown()
    go(page, B)
    server.shared.set('a', ['bot'])
    title(page, 'Seen by the agent')
    go(page, C)
    push(page, `${C}next`)
    expect(recorded()).toEqual([B])
    expect(onDisk()[0]?.title).toBe('')
    server.taken.add('a')
    go(page, C)
    expect(recorded()).toEqual([C, B])
  })

  it('records no page that answers with an error, also after a move inside it', async () => {
    const page = await shown()
    go(page, B, 404)
    push(page, `${B}#part`)
    expect(recorded()).toEqual([])
    go(page, C, 399)
    expect(recorded()).toEqual([C])
  })

  it('does not give a recorded page the title of the error page after it failed', async () => {
    const page = await shown()
    go(page, B)
    page.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', B, true)
    title(page, 'b.com')
    recorded()
    expect(onDisk()[0]?.title).toBe('')
  })

  it('records a push inside a page as a new entry', async () => {
    const page = await shown()
    go(page, B)
    push(page, `${B}next`)
    expect(recorded()).toEqual([`${B}next`, B])
  })

  it('puts a replaced address in the place of the page before, also after a fragment', async () => {
    const page = await shown()
    go(page, B)
    push(page, `${B}one`)
    replace(page, `${B}two`)
    expect(recorded()).toEqual([`${B}two`, B])
    push(page, `${B}two#part`)
    replace(page, `${B}three`)
    expect(recorded()).toEqual([`${B}three`, B])
  })

  it('records a push once the tab holds as many entries as Chromium keeps', async () => {
    const page = await shown()
    go(page, B)
    // The oldest entry goes, so the place does not move.
    page.loaded.shift()
    push(page, `${B}next`)
    expect(recorded()).toEqual([`${B}next`, B])
  })

  it('answers only the command bar, with the pages of the space in front', async () => {
    putHistory(visit(B), visit(C, 'work'))
    await shown()
    expect(found('.com')).toEqual([B])
    expect(search('.com', main().webContents)).toEqual({ bookmarks: [], history: [] })
  })

  it('leaves out open tabs and found bookmarks before the limit', async () => {
    const pages = [1, 2, 3, 4, 5].map((n) => `${B}${n}`)
    put('bookmarks.json', { version: 1, bookmarks: [{ title: 'C', url: C, folder: [] }] })
    putHistory(...[A, C, ...pages].map((url) => visit(url)))
    await shown()
    expect(found('.com')).toEqual(pages)
  })

  it('keeps the history over a restart', async () => {
    const page = await shown()
    go(page, B)
    go(page, C)
    await start()
    expect(found('b.com')).toEqual([B])
  })

  it('sets a damaged file aside and starts with no history', async () => {
    put('history.json', '{')
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await shown()
    logged.mockRestore()
    expect(readFileSync(file('history.json.bad'), 'utf8')).toBe('{')
    expect(notices()).toHaveLength(1)
    expect(found('.com')).toEqual([])
  })

  it('drops the pages of a deleted space from the disk before the space is saved', async () => {
    putHistory(visit(B), visit(C, 'work'))
    put('history.json.bad', 'old')
    await shown()
    const { TabStore } = await import('./store')
    const retiredIds = TabStore.prototype.retiredIds
    let atSave: string[] = []
    const spy = vi.spyOn(TabStore.prototype, 'retiredIds').mockImplementation(function (this: InstanceType<typeof TabStore>) {
      atSave = onDisk().map((entry) => entry.url)
      return retiredIds.call(this)
    })
    ipc('space-delete', 'work')
    await settle()
    spy.mockRestore()
    expect(atSave).toEqual([B])
    expect(existsSync(file('history.json.bad'))).toBe(false)
    expect(fake.boxes.at(-1).detail).toContain('logins, cookies and history')
  })

  it('keeps the history when Clear History is cancelled', async () => {
    putHistory(visit(B))
    await shown()
    await clear(0)
    expect(found('.com')).toEqual([B])
    expect(onDisk().map((entry) => entry.url)).toEqual([B])
  })

  it('clears all spaces at once, with the file that was set aside', async () => {
    putHistory(visit(B), visit(C, 'work'))
    put('history.json.bad', 'old')
    await shown()
    await clear()
    expect(onDisk()).toEqual([])
    expect(existsSync(file('history.json.bad'))).toBe(false)
    expect(found('.com')).toEqual([])
  })

  it('does not bring a cleared page back with a write that was waiting', async () => {
    const page = await shown()
    go(page, B)
    await clear()
    expect(recorded()).toEqual([])
  })

  it('keeps the list and says so when the clear cannot be written', async () => {
    putHistory(visit(B))
    await shown()
    mkdirSync(file('history.json.tmp'))
    await clear()
    expect(notices().at(-1)[1]).toContain('Could not clear the history')
    expect(found('.com')).toEqual([B])
  })

  describe('a tab that loads its page again', () => {
    const then = new Date(2026, 4, 10, 8, 0).getTime()
    const times = () => {
      recorded()
      return onDisk().map((entry: { url: string; at?: number }) => [entry.url, entry.at])
    }
    /** Tab a was restored behind tab b, and the user opens it at noon. */
    async function restarted(...history: object[]) {
      vi.setSystemTime(new Date(2026, 4, 10, 12, 0))
      put('history.json', { version: 1, history })
      putTabs(saved('a', A), saved('b', B))
      await start()
      ipc('activate', 'a')
      return viewOn(A).webContents
    }

    it('keeps the old time after a restart, also on a second load', async () => {
      const page = await restarted({ ...visit(A), at: then })
      go(page, A)
      go(page, A)
      title(page, 'Page A')
      expect(times()).toEqual([[A, then]])
      expect(onDisk()[0]?.title).toBe('Page A')
    })

    it('does not bring back a page that is not in the history', async () => {
      const page = await restarted()
      go(page, A)
      expect(times()).toEqual([])
    })

    it('records the address again once the user went to it', async () => {
      const page = await restarted({ ...visit(A), at: then })
      go(page, A)
      go(page, C)
      go(page, A)
      expect(times()[0]![1]).toBeGreaterThan(then)
    })

    it('records an address that the user enters while the page loads', async () => {
      const page = await restarted({ ...visit(A), at: then })
      ipc('navigate', 'a', A)
      go(page, A)
      expect(times()[0]![1]).toBeGreaterThan(then)
    })

    it('keeps the old time when a sleeping tab wakes', async () => {
      const page = await restarted()
      go(page, C)
      const before = times()
      ipc('activate', 'b')
      vi.advanceTimersByTime(11 * 60_000)
      expect(state().tabs[0]!.sleeping).toBe(true)
      ipc('activate', 'a')
      await settle()
      go(fake.views.at(-1).webContents, C)
      expect(times()).toEqual(before)
    })
  })

  describe('view', () => {
    const list = (limit = 100, query = '', sender?: unknown) =>
      fake.ipc.get('history:list')!({ sender: sender ?? main().webContents }, 'personal', query, limit)
    const urls = (): string[] => list().visits.map((entry: { url: string }) => entry.url)
    const changes = () => main().webContents.sent.filter(([channel]: [string]) => channel === 'history:changed').length
    /** Picks a range in the menu of the view, and answers its question. */
    const clearRange = async (label: string, response = 1) => {
      fake.response = response
      ipc('history:clear-menu', 'personal')
      fake.menus.at(-1).find((item: any) => item.label === label).click()
      await settle()
    }
    const at = (url: string, when: Date, profileId = 'personal') => ({ ...visit(url, profileId), at: when.getTime() })
    const D = 'https://d.com/'

    /** Noon, with a page of ten minutes ago, one of this morning, one of last night and one with no time. */
    async function atNoon() {
      vi.setSystemTime(new Date(2026, 4, 10, 12, 0))
      putHistory(
        at(B, new Date(2026, 4, 10, 11, 50)),
        at(C, new Date(2026, 4, 10, 8, 0)),
        at(D, new Date(2026, 4, 9, 23, 0)),
        visit(`${D}old`),
        at(`${B}work`, new Date(2026, 4, 10, 11, 59), 'work')
      )
      return shown()
    }

    it('gives the window a page of one space, and nothing to any other sender', async () => {
      await atNoon()
      expect(list(2)).toMatchObject({ visits: [{ url: B }, { url: C }], more: true })
      expect(list(4).more).toBe(false)
      expect(list(100, 'c.com').visits).toMatchObject([{ url: C }])
      expect(list(100, '', viewOn(A).webContents)).toEqual({ visits: [], more: false })
      expect(list(-1)).toEqual({ visits: [], more: false })
      expect(JSON.stringify(state())).not.toContain('b.com/work')
    })

    it('says that the history changed when the user visits a page, and not for a page of an agent', async () => {
      const page = await shown()
      go(page, B)
      vi.advanceTimersByTime(100)
      expect(changes()).toBeGreaterThan(0)
      const before = changes()
      server.shared.set('a', ['bot'])
      go(page, C)
      vi.advanceTimersByTime(100)
      expect(changes()).toBe(before)
      expect(urls()).toEqual([B])
    })

    it('removes one page of one space from the file at once, and keeps the file that was set aside', async () => {
      await atNoon()
      put('history.json.bad', 'old')
      ipc('history:remove', 'personal', C)
      expect(onDisk().map((entry) => entry.url)).toEqual([B, D, `${D}old`, `${B}work`])
      expect(readFileSync(file('history.json.bad'), 'utf8')).toBe('old')
      expect(urls()).toEqual([B, D, `${D}old`])
    })

    it('keeps the page and says so when the removal cannot be written', async () => {
      await atNoon()
      mkdirSync(file('history.json.tmp'))
      ipc('history:remove', 'personal', C)
      expect(notices().at(-1)[1]).toContain('Could not clear the history')
      expect(urls()).toContain(C)
    })

    it.each([
      ['Last hour in this space...', [C, D, `${D}old`]],
      ['Today in this space...', [D, `${D}old`]],
      ['All history of this space...', []]
    ])('%s removes that time from this space only', async (label, left) => {
      await atNoon()
      put('history.json.bad', 'old')
      await clearRange(label)
      expect(existsSync(file('history.json.bad'))).toBe(true)
      expect(urls()).toEqual(left)
      expect(onDisk().map((entry) => entry.url)).toEqual([...left, `${B}work`])
      expect(fake.boxes.at(-1).detail).toContain('Other spaces keep their history')
    })

    it('removes nothing when the question is cancelled', async () => {
      await atNoon()
      await clearRange('All history of this space...', 0)
      expect(urls()).toEqual([B, C, D, `${D}old`])
    })

    it('shows with Cmd+Y, and brings back a hidden sidebar in place of the Devices list', async () => {
      await shown()
      ipc('sidebar', false)
      ipc('devices-open', true)
      menuItem('Go', 'Show History').click()
      expect(menuItem('Go', 'Show History').accelerator).toBe('CmdOrCtrl+Y')
      expect(state()).toMatchObject({ historyAsked: 1, sidebar: true, devices: false })
    })
  })
})

const startLoad =(page: any, over: object = {}) =>
  page.emit('did-start-navigation', { url: B, isMainFrame: true, isSameDocument: false, ...over })
const tabNow = (id = 'a') => state().tabs.find((tab) => tab.id === id)!

describe('a page that loads', () => {
  async function shown() {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    return viewOn(A).webContents
  }
  const states = () => main().webContents.sent.filter(([channel]: [string]) => channel === 'state').length

  it('loads from the start of a new document until the page stops', async () => {
    const page = await shown()
    startLoad(page)
    expect(tabNow().loading).toBe(true)
    page.emit('did-stop-loading')
    expect(tabNow().loading).toBe(false)
  })

  it('does not load for a move inside the page or a frame that loads late', async () => {
    const page = await shown()
    startLoad(page, { isSameDocument: true })
    startLoad(page, { isMainFrame: false })
    expect(tabNow().loading).toBe(false)
  })

  it('sends nothing when the value stays the same', async () => {
    const page = await shown()
    startLoad(page)
    vi.advanceTimersByTime(100)
    const before = states()
    startLoad(page)
    page.emit('did-finish-load')
    vi.advanceTimersByTime(100)
    expect(states()).toBe(before)
  })

  it('is never written to the saved tabs', async () => {
    const page = await shown()
    startLoad(page)
    fake.app.emit('before-quit', { preventDefault: () => undefined })
    expect(readFileSync(file('tabs.json'), 'utf8')).not.toContain('loading')
  })

  it('ends when the process of the page ends', async () => {
    const page = await shown()
    startLoad(page)
    page.emit('render-process-gone', {}, { reason: 'crashed' })
    expect(tabNow().loading).toBe(false)
  })

  it('ends when a tab that never finished falls asleep', async () => {
    const page = await shown()
    startLoad(page)
    ipc('activate', 'b')
    vi.advanceTimersByTime(11 * 60_000)
    expect(tabNow()).toMatchObject({ sleeping: true, loading: false })
  })

  it('stops from the button and from the menu', async () => {
    const page = await shown()
    ipc('stop', 'a')
    menuItem('View', 'Stop').click()
    expect(page.asked).toEqual(['stop', 'stop'])
    expect(menuItem('View', 'Stop').accelerator).toBe('CmdOrCtrl+.')
  })

  it('shows no error page for a load that was stopped', async () => {
    const page = await shown()
    page.emit('did-fail-load', {}, -3, 'ERR_ABORTED', B, true)
    expect(state().problem).toBeNull()
    expect(tabNow().url).toBe(A)
  })

  it('keeps the asked address when a first load is stopped, and wakes it with a plain load', async () => {
    await shown()
    ipc('open', 'https://never.com/', 'personal', 'personal-main', false)
    const page = viewOn('https://never.com/').webContents
    const id = state().activeTabId!
    startLoad(page)
    ipc('stop', id)
    page.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'https://never.com/', true)
    page.emit('did-stop-loading')
    expect(tabNow(id)).toMatchObject({ url: 'https://never.com/', title: '', loading: false })
    // Nothing committed, as after a real stop. The fake commits at once, so the list is emptied here.
    page.loaded = []
    ipc('activate', 'a')
    vi.advanceTimersByTime(11 * 60_000)
    ipc('activate', id)
    expect(fake.views.at(-1).webContents.loaded).toEqual(['https://never.com/'])
  })

  it('shows a pop-up page that already loads as loading', async () => {
    const page = await shown()
    const made = new page.constructor(page.session)
    made.loadingMain = true
    page.openHandler({ url: 'about:blank' }).createWindow({ webContents: made })
    expect(tabNow(state().activeTabId!).loading).toBe(true)
  })
})

describe('Back and Forward', () => {
  const PAGES = Array.from({ length: 14 }, (_, n) => `https://a.com/${n}`)

  async function shown(at = 0) {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    const page = viewOn(A).webContents
    page.navigationHistory.getAllEntries = () => PAGES.map((url, n) => ({ url, title: n === 1 ? '' : `Page ${n}` }))
    page.loaded = [...PAGES]
    page.navigationHistory.getActiveIndex = () => at
    return page
  }

  it('says which way the page on screen can go', async () => {
    const page = await shown()
    page.emit('did-navigate', {}, A, 200)
    expect(state().history).toEqual({ back: false, forward: true })
  })

  it('tells the window after a move inside a frame', async () => {
    const page = await shown()
    vi.advanceTimersByTime(100)
    page.navigationHistory.getActiveIndex = () => 13
    page.emit('did-navigate-in-page', {}, 'https://ads.test/#2', false)
    vi.advanceTimersByTime(100)
    expect(main().webContents.sent.at(-1)[1].history).toEqual({ back: true, forward: false })
  })

  it('keeps up with a frame after a woken tab drops its doubled entry', async () => {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    ipc('activate', 'b')
    vi.advanceTimersByTime(11 * 60_000)
    ipc('home', true)
    ipc('close', 'b')
    // An agent's read loads the address again, on top of the restored entry.
    const page = host().wc('a') as any
    const told = () => {
      vi.advanceTimersByTime(100)
      return main().webContents.sent.filter(([channel]: [string]) => channel === 'state').at(-1)[1].history.back
    }
    page.emit('did-frame-navigate')
    page.emit('did-navigate', {}, A, 200)
    expect(told()).toBe(false)
    page.loaded.push('https://ads.test/')
    page.emit('did-navigate-in-page', {}, 'https://ads.test/', false)
    expect(told()).toBe(true)
  })

  it('lists up to 10 pages on one side, nearest first, and goes to the one picked', async () => {
    const page = await shown(12)
    ipc('history-menu', 'a', true)
    const items = fake.menus.at(-1)
    expect(items.map((item: any) => item.label)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map((n) => `Page ${n}`))
    items[2].click()
    expect(page.asked).toEqual([9])
  })

  it('names a page with no title by its address, and cuts a long title', async () => {
    const page = await shown(2)
    page.navigationHistory.getAllEntries = () => [
      { url: A, title: `Long\n${'x'.repeat(100)}` },
      { url: B, title: '' },
      { url: A, title: 'now' }
    ]
    ipc('history-menu', 'a', true)
    expect(fake.menus.at(-1).map((item: any) => item.label)).toEqual([B, `Long ${'x'.repeat(54)}…`])
  })

  it('opens no menu when there is no page on that side', async () => {
    await shown()
    ipc('history-menu', 'a', true)
    expect(fake.menus).toEqual([])
  })

  it('knows the history of a sleeping tab, and wakes it on the page asked for', async () => {
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    ipc('navigate', 'a', 'https://a.com/second')
    ipc('activate', 'b')
    vi.advanceTimersByTime(11 * 60_000)
    // Closing the tab in front on Home leaves the sleeping one active.
    ipc('home', true)
    ipc('close', 'b')
    expect(state()).toMatchObject({ activeTabId: 'a', history: { back: true, forward: false } })
    ipc('back', 'a')
    expect(fake.views.at(-1).webContents.restored).toBe(0)
    expect(state().home).toBe(false)
  })
})

describe('bookmarking the page on screen', () => {
  type Saved = { title: string; url: string; folder: string[] }
  const onDisk = (): Saved[] => (existsSync(file('bookmarks.json')) ? JSON.parse(readFileSync(file('bookmarks.json'), 'utf8')).bookmarks : [])
  const putBookmarks = (...bookmarks: Saved[]) => put('bookmarks.json', { version: 1, bookmarks })
  const mark = (url: string, folder: string[] = [], title = 'Saved') => ({ title, url, folder })
  const press = () => ipc('bookmarks:toggle-page')
  const starred = () => state().bookmarked

  async function shown(url = A): Promise<any> {
    putTabs(saved('a', url))
    await start()
    ipc('activate', 'a')
    return viewOn(url).webContents
  }

  it('adds the page with its title at the top level, and takes it away again', async () => {
    await shown()
    expect(starred()).toBe(false)
    press()
    expect(onDisk()).toEqual([mark(A, [], 'a')])
    expect(starred()).toBe(true)
    press()
    expect(onDisk()).toEqual([])
    expect(starred()).toBe(false)
  })

  it('does the same from the menu', async () => {
    await shown()
    menuItem('Go', 'Bookmark This Page').click()
    expect(onDisk().map((bookmark) => bookmark.url)).toEqual([A])
  })

  it('removes each bookmark of the page, and puts them back in their folders and places', async () => {
    const before = [mark('https://www.a.com', ['Work']), mark(B), mark(A, [], 'Again')]
    putBookmarks(...before)
    await shown()
    expect(starred()).toBe(true)
    press()
    expect(onDisk()).toEqual([mark(B)])
    expect(notices().at(-1)[1]).toBe('Removed 2 bookmarks of this page. Press the star again to undo')
    press()
    expect(onDisk()).toEqual([mark('https://www.a.com/', ['Work']), mark(B), mark(A, [], 'Again')])
    expect(notices().at(-1)[1]).toBe('2 bookmarks restored')
  })

  it('names the removed bookmark, with a long title cut', async () => {
    putBookmarks(mark(A, [], 'x'.repeat(100)))
    await shown()
    press()
    expect(notices().at(-1)[1]).toBe(`Removed bookmark "${'x'.repeat(40)}...". Press the star again to undo`)
  })

  it('never saves a name or a password from the address', async () => {
    const page = await shown()
    page.emit('did-navigate', {}, 'https://ann:secret@a.com/', 200)
    press()
    expect(onDisk().map((bookmark) => bookmark.url)).toEqual([A])
    expect(readFileSync(file('bookmarks.json'), 'utf8')).not.toContain('secret')
    expect(starred()).toBe(true)
  })

  it('follows a move inside the page, where only a route in the hash is another page', async () => {
    putBookmarks(mark(A))
    const page = await shown()
    const move = (url: string) => page.emit('did-navigate-in-page', {}, url, true)
    move(`${A}#part`)
    expect(starred()).toBe(true)
    move(`${A}#/inbox`)
    expect(starred()).toBe(false)
    move(`${A}next`)
    expect(starred()).toBe(false)
  })

  it('follows the tab in front, and edits in the panel', async () => {
    putBookmarks(mark(B))
    putTabs(saved('a', A), saved('b', B))
    await start()
    ipc('activate', 'a')
    expect(starred()).toBe(false)
    ipc('activate', 'b')
    expect(starred()).toBe(true)
    ipc('bookmarks:edit', JSON.stringify([[], B]), 'Saved', A)
    expect(starred()).toBe(false)
  })

  it.each(['about:blank', 'blob:https://a.com/1', 'file:///tmp/plan.html'])('does nothing for %s', async (url) => {
    const page = await shown()
    page.emit('did-navigate', {}, url, 200)
    expect(starred()).toBeNull()
    press()
    expect(onDisk()).toEqual([])
    expect(notices().at(-1)[1]).toBe('Open a web page to bookmark it')
  })

  it('does nothing behind Home, and for a page that did not load', async () => {
    const page = await shown()
    ipc('home', true)
    expect(starred()).toBeNull()
    press()
    ipc('home', false)
    page.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', A, true)
    expect(starred()).toBeNull()
    press()
    expect(onDisk()).toEqual([])
  })

  it('keeps the star and says why when the list cannot be saved, and undo still works later', async () => {
    putBookmarks(mark(A, ['Work']))
    await shown()
    mkdirSync(file('bookmarks.json.tmp'))
    press()
    expect(starred()).toBe(true)
    expect(notices().at(-1)[1]).toContain('Could not save the bookmarks')
    rmSync(file('bookmarks.json.tmp'), { recursive: true })
    press()
    mkdirSync(file('bookmarks.json.tmp'))
    press()
    rmSync(file('bookmarks.json.tmp'), { recursive: true })
    press()
    expect(onDisk()).toEqual([mark(A, ['Work'])])
  })

  it('takes no press from a web page', async () => {
    const page = await shown()
    fake.ipc.get('bookmarks:toggle-page')!({ sender: page })
    expect(onDisk()).toEqual([])
  })
})

describe('open a file, save a page and view its source', () => {
  const openFile = () => menuItem('File', 'Open File...').click()
  const save = () => menuItem('File', 'Save Page As...').click()
  const source = () => menuItem('View', 'View Source').click()
  const urls = () => state().tabs.map((tab) => tab.url)

  async function shown(url = A, title = 'a'): Promise<any> {
    putTabs({ ...saved('a', url), title }, saved('b', B))
    await start()
    ipc('activate', 'a')
    return viewOn(url)!.webContents
  }
  /** Saves and gives what the save box offered. */
  async function offered(): Promise<string> {
    save()
    await settle()
    return fake.boxes.at(-1).defaultPath
  }
  const startDownload = async (page: any, url: string) => {
    const item = new FakeDownload(url, 'file')
    page.session.emit('will-download', {}, item, page)
    await settle()
    return item
  }

  it('opens each chosen file in a tab, and says where one that no tab can show went', async () => {
    await shown()
    fake.openPaths = ['/tmp/notes/plan #1.html', '/tmp/notes/all.zip', '/tmp/notes/photo.PNG']
    openFile()
    await settle()
    expect(urls()).toEqual([A, B, 'file:///tmp/notes/plan%20%231.html', 'file:///tmp/notes/photo.PNG'])
    expect(notices().at(-1)[1]).toBe('all.zip cannot open in a tab. Shown in Finder')
  })

  it('saves a web page complete, under a clean name from its title', async () => {
    const page = await shown(A, '../Plan: a/b')
    fake.savePath = file('plan.html')
    expect(await offered()).toBe(join(dir, 'downloads', '_Plan_ a_b.html'))
    expect(page.saves).toEqual([file('plan.html')])
    expect(state().toast).toMatchObject({ name: 'plan.html', ok: true, page: true })
  })

  it('cuts a long title so that the name fits on the disk', async () => {
    await shown(A, '雪'.repeat(200))
    expect(basename(await offered())).toBe(`${'雪'.repeat(80)}.html`)
  })

  it('says so when the page could not be written', async () => {
    await shown()
    fake.savePath = file('missing/plan.html')
    await offered()
    expect(state().toast).toMatchObject({ ok: false, page: true })
  })

  it('does not take the old file for a new save when the page could not be written over it', async () => {
    const page = await shown()
    fake.savePath = file('plan.html')
    writeFileSync(fake.savePath, 'old')
    utimesSync(fake.savePath, 0, 0)
    await offered()
    expect(state().toast).toMatchObject({ ok: true, page: true })
    // Chromium resolves and leaves the file as it was.
    page.savePage = async () => {}
    await offered()
    expect(state().toast).toMatchObject({ ok: false, page: true })
  })

  it('saves nothing after Cancel, or when the page moved on while the box was open', async () => {
    const page = await shown()
    await offered()
    fake.savePath = file('plan.html')
    save()
    page.loaded.push(`${A}next`)
    await settle()
    expect(page.saves).toEqual([])
    expect(notices().at(-1)[1]).toBe('The page changed, so nothing was saved')
  })

  it.each([
    ['application/pdf', 'https://a.com/files/report%202.pdf?key=1#page=2', 'report 2.pdf', 'https://a.com/files/report%202.pdf?key=1'],
    ['image/png', 'https://a.com/image', 'image.png', 'https://a.com/image']
  ])('downloads a %s as the file itself, to the chosen path', async (type, url, name, fetched) => {
    const page = await shown(url)
    page.contentType = type
    fake.savePath = file('chosen')
    expect(basename(await offered())).toBe(name)
    expect(page.downloads).toEqual([fetched])
    expect(page.saves).toEqual([])
    const item = await startDownload(page, fetched)
    expect(item.path).toBe(file('chosen'))
    item.finish('completed')
    expect(state().toast).toMatchObject({ name: 'chosen', ok: true, page: true })
  })

  it('opens the source in a new tab right after the page', async () => {
    await shown()
    source()
    expect(urls()).toEqual([A, `view-source:${A}`, B])
    expect(state().tabs.find((tab) => tab.id === state().activeTabId)?.url).toBe(`view-source:${A}`)
  })

  it('opens the source of a page with a password in its address without the password', async () => {
    const page = await shown()
    page.loaded.push('https://ada:fake-pass@a.com/x')
    source()
    expect(urls()[1]).toBe('view-source:https://a.com/x')
  })

  it('keeps the source address when Chromium reports the page address, and keeps no history or saved tab', async () => {
    await shown()
    source()
    const page = viewOn(`view-source:${A}`)!.webContents
    page.emit('did-navigate', {}, A, 200)
    expect(urls()[1]).toBe(`view-source:${A}`)
    // Again for a source tab: it has no source of its own.
    source()
    expect(urls()).toHaveLength(3)
    vi.advanceTimersByTime(5000)
    expect(JSON.parse(readFileSync(file('tabs.json'), 'utf8')).tabs.map((tab: { url: string }) => tab.url)).toEqual([A, B])
    // Chromium reported the page's own address, and the source view is no visit of it.
    expect(existsSync(file('history.json')) ? readFileSync(file('history.json'), 'utf8') : '').not.toContain(A)
    ipc('close', state().activeTabId)
    expect(state().closedCount['personal'] ?? 0).toBe(0)
  })

  it('saves the source as the file the server sends', async () => {
    await shown()
    source()
    const page = viewOn(`view-source:${A}`)!.webContents
    fake.savePath = file('a.html')
    expect(basename(await offered())).toBe('download.html')
    expect(page.downloads).toEqual([A])
  })

  it('gives no agent a source, also in a shared tab', async () => {
    await shown()
    source()
    const id = state().activeTabId!
    expect(host().wc(id)).toBeUndefined()
    expect(host().tabs(['a', id]).map((tab) => tab.id)).toEqual(['a'])
    server.agents = [agent()]
    ipc('tab-menu', id)
    const items: any[] = fake.menus.at(-1)
    expect(items.at(-1)).toMatchObject({ label: 'No agent can read a page source', enabled: false })
    expect(items.filter((item) => item.label?.startsWith('Share with'))).toEqual([])
  })

  it('opens a file from Home, from Devices and with no tab open', async () => {
    await shown()
    const opened = async (name: string) => {
      fake.openPaths = [`/tmp/${name}`]
      openFile()
      await settle()
      return state().tabs.find((tab) => tab.id === state().activeTabId)?.url
    }
    ipc('home', true)
    expect(await opened('home.html')).toBe('file:///tmp/home.html')
    expect(state().home).toBe(false)
    ipc('devices-open', true)
    expect(await opened('devices.html')).toBe('file:///tmp/devices.html')
    expect(state().devices).toBe(false)
    for (const { id } of state().tabs) ipc('close', id)
    expect(state().tabs).toEqual([])
    expect(await opened('alone.html')).toBe('file:///tmp/alone.html')
  })

  it('saves and shows no source behind Home or for a page that did not load', async () => {
    const page = await shown()
    fake.savePath = file('plan.html')
    const all = async () => {
      save()
      source()
      await settle()
    }
    ipc('home', true)
    await all()
    ipc('home', false)
    page.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', A, true)
    await all()
    expect(urls()).toEqual([A, B])
    expect(page.saves).toEqual([])
    expect(fake.boxes).toEqual([])
  })
})

describe('links from other apps', () => {
  const link = (url: string) => {
    const event = { preventDefault: vi.fn() }
    fake.app.emit('open-url', event, url)
    return event
  }
  const front = () => state().tabs.find((tab) => tab.id === state().activeTabId)

  it('opens the link in the space in front, over Home', async () => {
    putTabs(saved('a', A), saved('w', 'https://w.com/', 'work'))
    await start()
    ipc('activate', 'w')
    ipc('home', true)
    expect(link(B).preventDefault).toHaveBeenCalled()
    expect(state().home).toBe(false)
    expect(front()).toMatchObject({ url: B, profileId: 'work', owner: null })
  })

  it('keeps a link that starts the app until the window can show it', async () => {
    putTabs(saved('a', A))
    await start(() => link(B))
    expect(state().home).toBe(false)
    expect(front()?.url).toBe(B)
    expect(state().tabs).toHaveLength(2)
  })

  it('takes only a web address as a link, and only an HTML file as a file', async () => {
    putTabs(saved('a', A))
    const openFile = (path: string) => fake.app.emit('open-file', { preventDefault: vi.fn() }, path)
    await start(() => link('file:///etc/hosts'))
    link('javascript:alert(1)')
    openFile('/tmp/run.command')
    expect(state().tabs).toHaveLength(1)
    expect(state().home).toBe(true)
    openFile('/tmp/my page.html')
    expect(front()?.url).toBe('file:///tmp/my%20page.html')
  })

  it('brings back a minimized window', async () => {
    await start()
    main().isMinimized = () => true
    main().restore = vi.fn()
    link(B)
    expect(main().restore).toHaveBeenCalledOnce()
  })

  it('asks macOS for one scheme at a time, and says so when both are set', async () => {
    await start()
    const press = () => menuItem('snowy', 'Set as Default Browser...').click()
    press()
    expect(fake.app.defaults).toEqual(['http'])
    press()
    expect(fake.app.defaults).toEqual(['http', 'https'])
    press()
    expect(fake.app.defaults).toEqual(['http', 'https'])
    expect(notices().at(-1)[1]).toBe('snowy is your default browser')
  })

  it('offers it only in the packaged app', async () => {
    await start()
    expect(menuItem('snowy', 'Set as Default Browser...').enabled).toBe(false)
  })
})

describe('the menu of a tab', () => {
  const urls = (profileId = 'personal') => state().tabs.filter((tab) => tab.profileId === profileId).map((tab) => tab.url)
  const items = () => fake.menus.at(-1)
  async function pick(id: string, label: string) {
    ipc('tab-menu', id)
    items().find((item: any) => item.label === label).click()
    await settle()
  }
  const at = (n: number) => `https://a.com/${n}`
  /** Tabs t0 to tn of one group, with `front` on screen. */
  async function open(n: number, front: string) {
    putTabs(...Array.from({ length: n }, (_, i) => saved(`t${i}`, at(i))))
    await start()
    ipc('activate', front)
  }

  it('opens a new tab right below, in front', async () => {
    await open(3, 't2')
    await pick('t0', 'New Tab Below')
    expect(urls()).toEqual([at(0), NEW_TAB_URL, at(1), at(2)])
    expect(state().activeTabId).toBe(state().tabs[1]!.id)
  })

  it('duplicates right below, in front, with the back history', async () => {
    await open(2, 't0')
    ipc('navigate', 't0', B)
    await pick('t0', 'Duplicate')
    const copy = state().tabs[1]!
    expect(urls()).toEqual([B, B, at(1)])
    expect(state().activeTabId).toBe(copy.id)
    expect(fake.views.at(-1).webContents.loaded).toEqual([at(0), B])
  })

  it('duplicates a sleeping tab with the history it slept with, and leaves it asleep', async () => {
    await open(2, 't0')
    ipc('navigate', 't0', B)
    ipc('activate', 't1')
    vi.advanceTimersByTime(11 * 60_000)
    await pick('t0', 'Duplicate')
    expect(state().tabs[0]!.sleeping).toBe(true)
    expect(fake.views.at(-1).webContents.loaded).toEqual([at(0), B])
  })

  it('duplicates a tab that still loads with a plain load', async () => {
    await open(1, 't0')
    // Nothing has committed yet.
    viewOn(at(0)).webContents.loaded.length = 0
    await pick('t0', 'Duplicate')
    expect(fake.views.at(-1).webContents.loaded).toEqual([at(0)])
  })

  it('does not share the copy of a shared tab', async () => {
    server.agents = [agent()]
    server.shared.set('t0', ['bot'])
    await open(1, 't0')
    await pick('t0', 'Duplicate')
    ipc('tab-menu', state().tabs[1]!.id)
    expect(items().at(-1).label).toBe('Share with bot')
  })

  it('offers an agent tab no duplicate and no new tab, and reloads it without focus', async () => {
    await open(1, 't0')
    const id = host().newTab('personal', B, 'bot')!
    ipc('tab-menu', id)
    const labels = items().map((item: any) => item.label)
    expect(labels).not.toContain('Duplicate')
    expect(labels).not.toContain('New Tab Below')
    await pick(id, 'Reload')
    const page = viewOn(B).webContents
    expect(page.reloads).toBe(1)
    expect(page.focused).toBe(0)
    expect(state().activeTabId).toBe('t0')
  })

  it.each([
    ['another agent with access', [agent(), agent({ client: 'helper' })], 'Share with helper'],
    ['no other one', [agent()], 'No other agent has access to this profile']
  ])('does not offer to share an agent tab with its owner, beside %s', async (_name, agents, label) => {
    server.agents = agents
    await open(1, 't0')
    const id = host().newTab('personal', B, 'bot')!
    // The server counts the owner among the agents that can use its tab.
    server.shared.set(id, ['bot'])
    ipc('tab-menu', id)
    const labels = items().map((item: any) => item.label)
    expect(labels.slice(labels.lastIndexOf(undefined) + 1)).toEqual([label])
  })

  it('wakes a sleeping tab behind to reload it', async () => {
    await open(2, 't1')
    await pick('t0', 'Reload')
    expect(state().tabs[0]!.sleeping).toBe(false)
    expect(state().activeTabId).toBe('t1')
    expect(viewOn(at(0)).visible).toBe(false)
  })

  it('mutes a sleeping tab, and its page is muted when it wakes', async () => {
    await open(2, 't1')
    await pick('t0', 'Mute')
    expect(state().tabs[0]).toMatchObject({ muted: true, sleeping: true })
    ipc('activate', 't0')
    expect(viewOn(at(0)).webContents.audioMuted).toBe(true)
  })

  it('copies the address', async () => {
    await open(1, 't0')
    await pick('t0', 'Copy Address')
    expect(fake.copied).toEqual([{ text: at(0) }])
  })

  it('closes the others, shows the kept tab and wakes none on the way', async () => {
    await open(4, 't3')
    const views = fake.views.length
    await pick('t1', 'Close Others')
    expect(urls()).toEqual([at(1)])
    expect(state().activeTabId).toBe('t1')
    expect(fake.views.slice(views).map((view) => view.webContents?.loaded)).toEqual([[at(1)]])
    expect(fake.boxes).toEqual([])
  })

  it('closes the tabs below, and keeps the tab in front when it is not one of them', async () => {
    await open(4, 't0')
    await pick('t1', 'Close Tabs Below')
    expect(urls()).toEqual([at(0), at(1)])
    expect(state().activeTabId).toBe('t0')
  })

  it('asks before it closes more tabs than Reopen can bring back', async () => {
    await open(7, 't0')
    fake.response = 1
    await pick('t0', 'Close Others')
    expect(fake.boxes[0]).toMatchObject({ message: 'Close 6 tabs?', defaultId: 1 })
    expect(urls()).toHaveLength(7)
    fake.response = 0
    await pick('t0', 'Close Others')
    expect(urls()).toEqual([at(0)])
  })

  /** Gives each tab a page, puts t0 in front, and leaves half-written work in the named ones. */
  async function withDrafts(n: number, ...drafts: number[]) {
    await open(n, 't0')
    for (let i = 1; i < n; i++) ipc('activate', `t${i}`)
    ipc('activate', 't0')
    for (const i of drafts) viewOn(at(i)).webContents.unsaved = true
  }

  it('asks the page before Close, as Cmd+W does', async () => {
    await withDrafts(2, 1)
    fake.response = 1
    await pick('t1', 'Close')
    expect(fake.boxes).toMatchObject([{ message: `Leave ${new URL(at(1)).host}?` }])
    expect(urls()).toEqual([at(0), at(1)])
  })

  it.each(['Close Others', 'Close Tabs Below'])('asks once about all the unsaved work before %s', async (label) => {
    await withDrafts(3, 1, 2)
    fake.response = 1
    await pick('t0', label)
    expect(fake.boxes).toMatchObject([{ message: 'Close 2 tabs?', detail: '2 tabs have unsaved changes.', defaultId: 1, cancelId: 1 }])
    expect(urls()).toEqual([at(0), at(1), at(2)])
    fake.response = 0
    await pick('t0', label)
    expect(fake.boxes).toHaveLength(2)
    expect(urls()).toEqual([at(0)])
  })

  it('still counts the unsaved work of a tab with open developer tools', async () => {
    await withDrafts(2, 1)
    viewOn(at(1)).webContents.openDevTools()
    fake.response = 1
    await pick('t0', 'Close Others')
    expect(fake.boxes).toMatchObject([{ detail: '1 tab has unsaved changes.' }])
    expect(urls()).toEqual([at(0), at(1)])
  })

  it('reopens the last closed tab', async () => {
    await open(2, 't0')
    await pick('t1', 'Close')
    expect(urls()).toEqual([at(0)])
    await pick('t0', 'Reopen Closed Tab')
    expect(urls()).toEqual([at(0), at(1)])
  })
})

describe('a page in full screen', () => {
  const whole = { x: 0, y: 0, width: 1280, height: 800 }
  const tile = { x: 248, y: 56, width: 1024, height: 736 }
  const EXIT = expect.stringContaining('document.exitFullscreen()')
  const unanswered = () => new Promise<never>(() => undefined)

  async function watching(): Promise<any> {
    putTabs(saved('b', B), saved('a', A))
    await start()
    ipc('activate', 'a')
    return viewOn(A)
  }

  async function full(): Promise<any> {
    const view = await watching()
    view.webContents.emit('enter-html-full-screen')
    await settle()
    return view
  }

  it('gets the whole window with square corners, and its tile back when it leaves', async () => {
    const view = await full()
    expect(view.bounds).toEqual(whole)
    expect(view.radius).toBe(0)
    expect(main().isFullScreen()).toBe(true)
    view.webContents.emit('leave-html-full-screen')
    await settle()
    expect(view.bounds).toEqual(tile)
    expect(view.radius).toBe(12)
    expect(main().isFullScreen()).toBe(false)
  })

  describe('the line that names the site', () => {
    // The link box and this line load the same file.
    const line = () => fake.windows.find((win) => win.file.endsWith('link-status.html'))

    it('shows once the window fills the screen, without the keyboard, and goes after 4 seconds', async () => {
      const view = await watching()
      view.webContents.emit('enter-html-full-screen')
      expect(line()).toBeUndefined()
      await settle()
      expect(line().webContents.sent.at(-1)[1]).toMatchObject({ site: 'a.com', rest: ' is full screen. Hold Esc to leave.', notice: true })
      expect([line().isVisible(), line().options.focusable, line().bounds]).toEqual([true, false, { x: 380, y: 24, width: 520, height: 40 }])
      vi.advanceTimersByTime(4000)
      expect(line().isVisible()).toBe(false)
      main().emit('focus')
      expect(line().isVisible()).toBe(false)
    })

    it('goes at once when the page leaves', async () => {
      const view = await full()
      view.webContents.emit('leave-html-full-screen')
      expect(line().isVisible()).toBe(false)
    })

    it('waits for the user to come back when another app is in front', async () => {
      const view = await watching()
      view.webContents.emit('enter-html-full-screen')
      main().isFocused = () => false
      await settle()
      expect(line()).toBeUndefined()
      main().isFocused = () => true
      main().emit('focus')
      expect(line().isVisible()).toBe(true)
    })
  })

  it('leaves the sidebar hidden when it was hidden before', async () => {
    const view = await watching()
    ipc('sidebar', false)
    view.webContents.emit('enter-html-full-screen')
    await settle()
    expect(view.bounds).toEqual(whole)
    view.webContents.emit('leave-html-full-screen')
    expect(view.bounds).toMatchObject({ x: 8 })
    expect(state().sidebar).toBe(false)
  })

  it('leaves a window in full screen that was there before', async () => {
    const view = await watching()
    main().fullScreen = true
    view.webContents.emit('enter-html-full-screen')
    view.webContents.emit('leave-html-full-screen')
    await settle()
    expect(main().isFullScreen()).toBe(true)
    expect(view.bounds).toEqual(tile)
  })

  it.each([
    ['another tab', () => ipc('activate', 'b')],
    ['the next tab', () => menuItem('Go', 'Next Tab').click()],
    ['Home', () => ipc('home', true)],
    ['Devices', () => ipc('devices-open', true)],
    ['a new tab', () => menuItem('File', 'New Tab').click()],
    ['a link from another app', () => fake.app.emit('open-url', { preventDefault: () => undefined }, 'https://c.com/')],
    ['the address field', () => menuItem('File', 'Open Address').click()],
    ['find', () => menuItem('View', 'Find in Page').click()],
    ['the history list', () => menuItem('Go', 'Show History').click()],
    ['the downloads list', () => menuItem('View', 'Downloads').click()],
    ['a failed load', () => viewOn(A).webContents.emit('did-fail-load', {}, -105, 'ERR_FAILED', A, true)],
    ['a crash', () => viewOn(A).webContents.emit('render-process-gone', {}, { reason: 'crashed' })]
  ])('leaves full screen for %s', async (_name, act) => {
    const view = await full()
    act()
    await settle()
    expect(view.webContents.scripts).toEqual([EXIT])
    expect(view.bounds).not.toEqual(whole)
    expect(main().isFullScreen()).toBe(false)
  })

  it.each([
    ['the tab closes', () => ipc('close', 'a')],
    ['the page closes itself', () => viewOn(A).webContents.close()]
  ])('leaves full screen when %s', async (_name, act) => {
    await full()
    act()
    await settle()
    expect(main().isFullScreen()).toBe(false)
  })

  it('takes the page out when the user takes the window out', async () => {
    const view = await full()
    main().setFullScreen(false)
    await settle()
    expect(view.webContents.scripts).toEqual([EXIT])
    expect(view.bounds).toEqual(tile)
    expect(main().isFullScreen()).toBe(false)
  })

  it('hides a window closed in full screen, with the page back in its tile', async () => {
    const view = await full()
    server.agents = [agent()]
    main().close()
    await settle()
    expect(main().isVisible()).toBe(false)
    expect(main().isFullScreen()).toBe(false)
    expect(view.bounds).toEqual(tile)
  })

  it.each([
    ['the tab of an agent the user watches', () => void ipc('activate', host().newTab('personal', 'https://c.com/', 'bot'))],
    ['the tab of an agent behind', () => void host().newTab('personal', 'https://c.com/', 'bot')],
    ['a tab of the user behind', () => ipc('activate', 'b')],
    ['a page under Home', () => ipc('home', true)]
  ])('never moves the window for %s', async (name, arrange) => {
    await watching()
    arrange()
    const view = name.includes('agent') ? viewOn('https://c.com/') : viewOn(A)
    const before = view.bounds
    const move = vi.spyOn(main(), 'setFullScreen')
    view.webContents.emit('enter-html-full-screen')
    expect(move).not.toHaveBeenCalled()
    expect(view.bounds).toEqual(before)
    expect(view.webContents.scripts).toEqual([EXIT])
  })

  // Chromium has told the page yes already, so a refusal at the permission leaves its button dead.
  it('answers yes to the request of every page', async () => {
    await watching()
    host().newTab('personal', 'https://c.com/', 'bot')
    main().focused = false
    vi.advanceTimersByTime(2000)
    for (const url of [A, 'https://c.com/', NEW_TAB_URL]) {
      const wc = viewOn(url).webContents
      expect(await new Promise((resolve) => wc.session.request(wc, 'fullscreen', resolve, {}))).toBe(true)
    }
  })

  it.each([
    ['the window has no keyboard', () => void (main().focused = false)],
    [
      'an agent that has the tab runs a step',
      () => {
        server.agents = [agent({ working: true })]
        server.shared.set('a', ['bot'])
      }
    ]
  ])('takes the page straight out, and keeps the window, when %s', async (_name, arrange) => {
    const view = await watching()
    arrange()
    const move = vi.spyOn(main(), 'setFullScreen')
    view.webContents.emit('enter-html-full-screen')
    await settle()
    expect(move).not.toHaveBeenCalled()
    expect(view.bounds).toEqual(tile)
    expect(view.webContents.scripts).toEqual([EXIT])
  })

  it('takes the window when the agent that has the tab is idle', async () => {
    const view = await watching()
    server.agents = [agent({ working: false }), agent({ client: 'other', working: true })]
    server.shared.set('a', ['bot'])
    view.webContents.emit('enter-html-full-screen')
    expect(view.bounds).toEqual(whole)
  })

  it('takes the window out only after the page is out', async () => {
    const view = await full()
    view.webContents.scriptDone = unanswered()
    ipc('activate', 'b')
    await settle()
    expect(main().isFullScreen()).toBe(true)
    view.webContents.emit('leave-html-full-screen')
    await settle()
    expect(main().isFullScreen()).toBe(false)
  })

  it('takes the window out when the page never answers', async () => {
    const view = await full()
    view.webContents.scriptDone = unanswered()
    ipc('activate', 'b')
    vi.advanceTimersByTime(999)
    await settle()
    expect(main().isFullScreen()).toBe(true)
    vi.advanceTimersByTime(1)
    await settle()
    expect(main().isFullScreen()).toBe(false)
  })

  it('keeps the window for the next page when the one before has not answered yet', async () => {
    const view = await full()
    view.webContents.scriptDone = unanswered()
    ipc('activate', 'b')
    const next = viewOn(B)
    next.webContents.emit('enter-html-full-screen')
    view.webContents.emit('leave-html-full-screen')
    vi.advanceTimersByTime(1000)
    await settle()
    expect(main().isFullScreen()).toBe(true)
    next.webContents.emit('leave-html-full-screen')
    await settle()
    expect(main().isFullScreen()).toBe(false)
  })

  // Blink refuses exitFullscreen until the page is in full screen, and the script can get there first.
  it('exits a page that is not in full screen yet once it is', async () => {
    const view = await full()
    ipc('activate', 'b')
    let changed = () => {}
    const page = {
      fullscreenElement: null as object | null,
      exitFullscreen: vi.fn(async () => undefined),
      addEventListener: (_name: string, listener: () => void) => void (changed = listener)
    }
    const done = new Function('document', `return ${view.webContents.scripts[0]}`)(page)
    expect(page.exitFullscreen).not.toHaveBeenCalled()
    page.fullscreenElement = {}
    changed()
    await done
    expect(page.exitFullscreen).toHaveBeenCalledOnce()
  })
})
