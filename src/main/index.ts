import {
  app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, session, shell, View, WebContentsView,
  type LoadURLOptions, type NavigationEntry, type PostBody, type Rectangle, type Session, type Size, type WebContents, type WebPreferences
} from 'electron'
import { randomInt } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { clientKeyPath, socketPath } from '../shared/socket'
import type { AppState, Problem, Profile, Tab } from '../shared/types'
import { canLoadAgain, isViewSource, NEW_TAB_URL, sameUrl, toUrl, withoutLogin } from '../shared/url'
import { selectedText } from './agent/cdp'
import { CLIENT_NAME, GrantStore, type Grant } from './agent/grants'
import { eligibleAgents } from './agent/inbox'
import { loadRecipes } from './agent/recipes'
import { loadStops } from './agent/stops'
import { agentCommand } from '../shared/agents'
import { blockClip, parseBlocks } from '../shared/blocks'
import { parseLatestRelease, RELEASES_API, type UpdateInfo } from '../shared/update'
import { editBookmark, inFolder, removeBookmark, searchBookmarks, type Bookmark } from '../shared/bookmarks'
import { addVisit, historyUrl, nameVisit, parseSavedHistory, searchHistory, type Visit } from '../shared/history'
import { wireHistoryView } from './history-view'
import { addCookies, copyFiles, memoryCookies } from './copy-space'
import { findBookmarkSources, importInto, loadBookmarks, readBookmarksFile, saveBookmarks } from './bookmarks'
import { groupServers, localPort, sameSource, serverLine } from '../shared/local'
import { onAgentEvent, setWatched } from './agent/pointer'
import {
  startAgentServer,
  type AgentServer,
  type ConnectOrigin,
  type SecretRequest,
  type WriteRequest
} from './agent/server'
import type { Host } from './agent/tools'
import { PageLogs } from './agent/page-log'
import { commandState, installCommand, runInstallCommand, userPathCommand } from './command-menu'
import { startDevices } from './devices/ipc'
import { Downloads } from './downloads'
import { downloadsRoot } from './downloads-plan'
import { DOWNLOAD_ACTIONS, type DownloadAction } from '../shared/downloads'
import { isInside, listDir, searchFiles } from './files'
import type { Mention } from '../shared/mentions'
import { availableCommands, COMMANDS, type CommandName, type PaletteAction, type PaletteMatches } from '../shared/palette'
import { Inspector } from './inspect'
import { LinkStatus } from './link-status'
import { paletteOf } from '../shared/look'
import { LookStore } from './look'
import { Overlay } from './overlay'
import { FullScreenNotice } from './fullscreen-notice'
import { exitPage, PageFullScreen } from './page-fullscreen'
import { pageMenu } from './page-menu'
import { inspectElement, openOwnTools, showConsole, toggleTools } from './page-tools'
import { Palette } from './palette'
import { FileActions } from './file-actions'
import { wireFileDrag } from './file-drag'
import { Finder } from './find'
import { FrozenPages } from './frozen'
import { wireFileMenu } from './file-menu'
import { findStoppable, lookupLocal, runProgram, stopServer } from './local'
import { historyChoices, watchNavigation } from './navigation'
import { perFrame } from './per-frame'
import { guardCertificates } from './certificates'
import { guardPermissions, type SitePermissions } from './permissions'
import { SiteInfo } from './site-info'
import { createSaver, createTabSaver, readSaved, readSidebar, readTabs, setAside, writeFileAtomic } from './persist'
import { PageBookmark } from './page-bookmark'
import { guardSignIn } from './sign-in'
import { plain } from './plain'
import { askSecret as askSecretCard, askUser } from './prompt'
import { Recorder } from './recorder'
import { recordingsDir } from './recording-plan'
import { wireScreenShare } from './screen-share'
import { sendToAgent } from './send'
import { DEFAULT_SPACES, parseSpaces } from './spaces'
import { SpareTab } from './spare-tab'
import { Suggestions } from './suggestions'
import { CLOSED_LIMIT, TabStore } from './store'
import { tabMenu, tabsBelow } from './tab-menu'
import { ANSWER_MS, Closing, refusesToClose, unsavedLine } from './unsaved'
import { zoomPercent, zoomStep } from './zoom'

/** The sidebar, the toolbar and the page are rounded tiles with a gap around each. The numbers match styles.css. */
const GAP = 8
const SIDEBAR_W = 232
const PAGE_TOP = 56
const PAGE_RADIUS = 12
/** The size of an agent's tab until the user opens it. */
const AGENT_VIEWPORT = { width: 1280, height: 800 }
const SLEEP_AFTER_MS = 10 * 60_000
const WORKING_MS = 5 * 60_000
const BACKGROUND_START = process.argv.includes('--background')

// macOS stops painting a window that other windows fully cover, and then no page can be captured.
// This keeps a covered window painting, so a recording goes on while the user works in another app.
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')

const isStr = (value: unknown): value is string => typeof value === 'string'

/** The value in a saved JSON file, or null when the file is missing or damaged. */
function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

const spacesFile = () => join(app.getPath('userData'), 'spaces.json')

/** Saved files that could not be used. Each was set aside, and the user is told once the window is up. */
const badFiles: string[] = []
const badFile = (name: string) => (error: unknown) => {
  console.error(`snowy: ${name}`, error)
  badFiles.push(name)
}

const tabsFile = () => join(app.getPath('userData'), 'tabs.json')
const savedTabs = readTabs(tabsFile(), badFile('tabs.json'))

/** When spaces.json cannot be used, the spaces come from the saved tabs, so no tab is lost. */
function loadSpaces(): Profile[] {
  let problem: unknown = new Error('not a list of spaces')
  try {
    const spaces = parseSpaces(readFileSync(spacesFile(), 'utf8'))
    // parseSpaces gives the default list itself only for a file with no usable space.
    if (spaces !== DEFAULT_SPACES) return spaces
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return DEFAULT_SPACES
    problem = error
  }
  setAside(spacesFile(), problem, badFile('spaces.json'))
  const ids = [...new Set(savedTabs.tabs.map((tab) => tab.profileId))]
  return ids.length ? ids.map((id) => DEFAULT_SPACES.find((space) => space.id === id) ?? { id, name: id }) : DEFAULT_SPACES
}

const retiredFile = () => join(app.getPath('userData'), 'retired-spaces.json')

function loadRetired(): string[] {
  const saved = readJson(retiredFile())
  return Array.isArray(saved) ? saved.filter(isStr) : []
}

const initialSpaces = loadSpaces()
const store = new TabStore(initialSpaces, loadRetired())

store.restore(savedTabs)
const tabsError = (error: unknown) => console.error('snowy: tabs file', error)
const tabSaver = createTabSaver(tabsFile(), () => store.saveState(), 1000, tabsError)

const bookmarksFile = () => join(app.getPath('userData'), 'bookmarks.json')
let bookmarks: Bookmark[] = loadBookmarks(bookmarksFile(), badFile('bookmarks.json'))

const historyFile = () => join(app.getPath('userData'), 'history.json')
let visits = parseSavedHistory(readSaved(historyFile(), 'history', badFile('history.json')) ?? {})
const historyError = (error: unknown) => console.error('snowy: history file', error)
const historySaver = createSaver(historyFile(), () => JSON.stringify({ version: 1, history: visits }), 5000, historyError)

/**
 * For history the user removed, so it is gone from the disk at once. A failed write throws. A file that
 * was set aside holds history too, but it is the only copy of what could not be read, so it goes only
 * with `dropBad`.
 */
function writeHistoryNow(dropBad: boolean): void {
  historySaver.save()
  if (dropBad) rmSync(`${historyFile()}.bad`, { force: true })
}

/** Tells the History view to read again. The message carries no history. */
const historyChanged = perFrame(() => {
  if (!win.isDestroyed()) win.webContents.send('history:changed')
})

function setVisits(next: Visit[]): void {
  visits = next
  historyChanged()
}

/** Removes visits from the list and the file at once. A failed write keeps them, and says so. */
function removeVisits(gone: (visit: Visit) => boolean, dropBad = false): void {
  const kept = visits
  setVisits(visits.filter((visit) => !gone(visit)))
  try {
    writeHistoryNow(dropBad)
  } catch (error) {
    setVisits(kept)
    historySaver.schedule()
    notify(`Could not clear the history: ${(error as Error).message}`)
  }
}

function saveSpaces(): void {
  // Retired ids first: after a crash between the two, a space comes back, and no id is free again.
  writeFileAtomic(retiredFile(), JSON.stringify(store.retiredIds()))
  writeFileAtomic(spacesFile(), JSON.stringify(store.snapshot().profiles))
}
// Written at once, or the next start would find no spaces.json and drop the recovered tabs.
if (badFiles.includes('spaces.json')) saveSpaces()

let win: BrowserWindow
let overlay: Overlay
const palette = new Palette()
const suggestions = new Suggestions(() => win, () => paletteOf(look.get()))
const views = new Map<string, WebContentsView>()
const lastActive = new Map<string, number>()
type SleepingHistory = { entries: NavigationEntry[]; index: number }
/** The history of each sleeping tab, with scroll positions and form text. It stays in memory and never goes to disk. */
const asleep = new Map<string, SleepingHistory>()
/** The tabs whose page was asked to close for sleep, until it closes or refuses. */
const fallingAsleep = new Map<string, SleepingHistory | null>()
/** The tabs whose page gave a check for unsaved work no answer. A close that comes late keeps the tab. */
const unanswered = new Map<string, SleepingHistory | null>()
const closing = new Closing()
/** How many questions about many tabs wait for their pages. A page that closes for one does not wake at once. */
let checkingPages = 0
/** The tabs whose page did not load or crashed. */
const problems = new Map<string, Problem>()
let lastProblem = 0
/** The page of each tab that was last recorded: its address in the history, its real one, and its place in the tab's history. */
const visited = new Map<string, { url: string; raw: string; index: number }>()
/** The address a sleeping or restored tab loads again. The user went nowhere, so its visit keeps its time. */
const reloading = new Map<string, string>()
/** The address of each tab whose page answered with an error, so a move inside that page does not record it. */
const errorPages = new Map<string, string>()
let shownId: string | null = null
let quitting = false

let agentsStopped = false
let update: UpdateInfo | null = null
// Home is the first screen. Opening or activating a tab replaces it.
let homeOpen = true
let devicesOpen = false
const sidebarFile = () => join(app.getPath('userData'), 'sidebar.json')
let sidebarShown = readSidebar(sidebarFile())
const look = new LookStore(app.getPath('userData'))
let agentServer: AgentServer | undefined
const devices = startDevices(() => win)

const downloadsDir = ()=> downloadsRoot(process.env['SNOWY_DOWNLOADS_DIR'], app.getPath('downloads'))

/** The tab showing this page. */
function tabOf(wc: WebContents): Tab | undefined {
  const id = [...views].find(([, view]) => view.webContents === wc)?.[0]
  return id ? store.get(id) : undefined
}

/** The agent that owns the tab showing this page, or null. */
const ownerOf = (wc: WebContents): string | null => tabOf(wc)?.owner ?? null

const untrusted = guardCertificates({ window: () => win, tabOf, front: () => (win.isVisible() ? frontPage() : undefined) })
const signIn = guardSignIn({
  window: () => win,
  tabOf,
  front: () => (win.isVisible() ? frontPage() : undefined),
  shared: (id) => (agentServer?.activeClients(id) ?? []).length > 0,
  taken: (id) => agentServer?.isTaken(id) === true,
  notify: (text) => notify(text)
})

/** For each session, what the user answered its sites. */
const permissions = new WeakMap<Session, SitePermissions>()

const siteInfo = new SiteInfo({
  window: () => win,
  onChange: () => emit(),
  untrusted,
  permissions: (session) => permissions.get(session),
  userPages: () => [...views].flatMap(([id, view]) => (store.get(id)?.owner === null && view.webContents ? [view.webContents] : [])),
  spaceName: (id) => store.snapshot().profiles.find((profile) => profile.id === id)?.name ?? id,
  confirmDelete: (message, detail) => confirmDelete(message, detail),
  notify: (text) => notify(text),
  reloads: (wc) => markSent(wc)
})

// Every session passes here once, so each space gets the handlers before its first page loads.
app.on('session-created', (created) => {
  // The user does not see the spare page, so it must not ask for anything either.
  const refused = (wc: WebContents) => spare.holds(wc) || ownerOf(wc) !== null
  const agentCanUse = (wc: WebContents) => (agentServer?.activeClients(tabOf(wc)?.id ?? '') ?? []).length > 0
  const captures = (wc: WebContents) => void capturing.add(wc)
  permissions.set(created, guardPermissions(created, { window: () => win, refused, agentCanUse, captures }))
  wireScreenShare(created, notify)
  created.on('will-download', (_e, item, source) => onDownload(source, item.getURLChain()[0] ?? item.getURL()))
})

/** Pages that have shown something. Until then the stored address is the one that was asked for. */
const loaded = new WeakSet<WebContents>()
/** Pages that got the screen, the camera or the microphone, until they load another page. */
const capturing = new WeakSet<WebContents>()
/** The address a tab had before the user typed another one, while its page has shown nothing. */
const replaced = new Map<string, string>()

const sameAddress = (a: string, b: string): boolean => URL.canParse(a) && URL.canParse(b) && new URL(a).href === new URL(b).href

/** A first load that becomes a download leaves a blank page: the tab goes back to its address, or closes. */
function onDownload(source: WebContents, url: string): void {
  const [id, view] = [...views].find(([, view]) => view.webContents === source) ?? []
  const tab = id ? store.get(id) : undefined
  if (!id || !view || !tab || loaded.has(source) || !sameAddress(tab.url, withoutLogin(url))) return
  const before = replaced.get(id)
  replaced.delete(id)
  if (before) {
    store.update(id, { url: before })
    void source.loadURL(before).catch(() => undefined)
    emit()
    return
  }
  // After this event, so the download still finds the tab that started it.
  if (!tab.pinned) setImmediate(() => closeTab(id, false))
}

const downloads = new Downloads({
  downloadsDir,
  // A download in a tab the user took over is the user's.
  ownerOf: (wc) => ([...views].some(([id, view]) => view.webContents === wc && agentServer?.isTaken(id)) ? null : ownerOf(wc)),
  onChange: () => emit(),
  openTab: (path) => openFileTab(path),
  notify,
  onList(list, progress) {
    if (win.isDestroyed()) return
    win.webContents.send('downloads', list)
    win.setProgressBar(progress)
  }
})

/** Shows the list in the sidebar, which comes back when it was hidden. */
function showDownloads(): void {
  leavePageFullScreen()
  if (!sidebarShown) setSidebar(true)
  win.webContents.focus()
  win.webContents.send('downloads:show')
}

const spare = new SpareTab({
  create(profileId) {
    const view = new WebContentsView({ webPreferences: pagePreferences({ profileId, owner: null }) })
    view.setBounds(parked(pageArea()))
    return view
  },
  space: () => (quitting || win.isDestroyed() ? null : store.activeProfileId())
})

const pageLogs = new PageLogs()

const inspector = new Inspector(onInspectChange, notify)
const finder = new Finder(emit)
const pageFullScreen = new PageFullScreen(() => win)
const pageStar = new PageBookmark({
  list: () => bookmarks,
  save: setBookmarks,
  page: () => (problems.has(store.activeId ?? '') || !frontPage() ? undefined : activeTab()),
  notify
})
const frozen = new FrozenPages()
const linkStatus = new LinkStatus({ window: () => win, area: pageArea, colors: () => paletteOf(look.get()) })
const fullScreenNotice = new FullScreenNotice({ window: () => win, colors: () => paletteOf(look.get()) })

let menuRecording = false
let addressFocus = 0
let historyAsked = 0

const recorder = new Recorder({
  recordingsDir: () => recordingsDir(downloadsDir()),
  onSaved: (path) => downloads.announceRecording(path),
  onChange() {
    // The menu label changes only when a recording starts or ends, not on every elapsed second.
    if ((recorder.state() !== null) !== menuRecording) buildMenu()
    emit()
  }
})

/** Starts recording the active tab, or stops the recording that runs. */
function toggleRecording(): void {
  if (recorder.busy) {
    void recorder.stop()
    return
  }
  const id = store.activeId
  const wc = id ? views.get(id)?.webContents : undefined
  if (!id || !wc) return notify('Open the tab to record it')
  void recorder.start(wc, id)
}

/** Takes over the tab on screen, or hands it back. */
function toggleTakeover(): void {
  const id = store.activeId
  if (!id || covered()) return notify('Open the tab to take it over')
  // Asked first: a tab whose agent was stopped or revoked can still be handed back.
  if (!agentServer?.setTaken(id, !agentServer.isTaken(id))) notify('No agent uses this tab')
}

function control(): AppState['control'] {
  const id = store.activeId
  if (!id || covered() || !agentServer) return null
  if (agentServer.isTaken(id)) return 'user'
  return agentServer.activeClients(id).length > 0 ? 'agent' : null
}

const appState = (): AppState => ({
  ...store.snapshot(),
  agentsStopped,
  update,
  home: homeOpen,
  activeProfileId: store.activeProfileId(),
  inspect: inspector.state(),
  find: finder.state(),
  bookmarked: pageStar.state(),
  zoom: zoomPercent(problems.has(store.activeId ?? '') ? undefined : frontPage()),
  addressFocus,
  historyAsked,
  problem: problems.get(store.activeId ?? '') ?? null,
  connection: connection(),
  devices: devicesOpen,
  sidebar: sidebarShown,
  look: look.get(),
  agents: agentServer?.agents() ?? [],
  questions: agentServer?.questions() ?? [],
  toast: downloads.toast(),
  mentions: openableMentions(),
  recipeRuns: agentServer?.recipeRuns() ?? [],
  activity: agentServer?.activityTotal() ?? 0,
  recording: recorder.state(),
  control: control(),
  history: canMove(store.activeId)
})

/** Whether the tab has a page to go back or forward to, asleep or not. */
function canMove(id: string | null): AppState['history'] {
  const history = views.get(id ?? '')?.webContents?.navigationHistory
  if (history) return { back: history.canGoBack(), forward: history.canGoForward() }
  const past = asleep.get(id ?? '')
  return { back: !!past && past.index > 0, forward: !!past && past.index < past.entries.length - 1 }
}

/** A sleeping tab wakes on the entry asked for, and comes to the front. */
function goToEntry(id: string, index: number): void {
  const wc = views.get(id)?.webContents
  if (wc) return wc.navigationHistory.goToIndex(index)
  const past = asleep.get(id)
  if (!past?.entries[index] || !store.activate(id)) return
  asleep.set(id, { entries: past.entries, index })
  showActive()
}

/** One step back or forward, by the user. */
function stepByUser(id: string, by: 1 | -1): void {
  markSent(views.get(id)?.webContents)
  const history = views.get(id)?.webContents?.navigationHistory
  if (history) return by < 0 ? history.goBack() : history.goForward()
  const past = asleep.get(id)
  if (past) goToEntry(id, past.index + by)
}

/** The native menu of the Back and Forward buttons. A page view would hide a menu drawn by the window. */
function historyMenu(id: string, back: boolean): void {
  const history = views.get(id)?.webContents?.navigationHistory
  const past = history ? { entries: history.getAllEntries(), index: history.getActiveIndex() } : asleep.get(id)
  if (!past) return
  const items = historyChoices(past.entries, past.index, back)
  if (items.length === 0) return
  const pick = (index: number) => {
    markSent(views.get(id)?.webContents)
    goToEntry(id, index)
    focusFront(id)
  }
  Menu.buildFromTemplate(items.map(({ index, label }) => ({ label, click: () => pick(index) }))).popup({ window: win })
}

/** A tab made behind takes no focus on a navigation, so a toolbar control gives its page the keyboard. */
function focusFront(id: string): void {
  const wc = views.get(id)?.webContents
  if (wc && wc === frontPage()) wc.focus()
}

/** The page on screen, or null when there is none or it did not load. */
function shownPage() {
  const tab = activeTab()
  const wc = frontPage()
  return tab && wc && !problems.has(tab.id) ? { wc, profileId: tab.profileId, address: tab.url } : null
}

function connection(): AppState['connection'] {
  const page = shownPage()
  return page && siteInfo.connection(page.wc, page.address)
}

/** `x` and `y` are where the button sits in the window UI, which has its own zoom. */
function openSiteMenu(x: unknown, y: unknown): void {
  const page = shownPage()
  if (!page || typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x + y)) return
  const zoom = win.webContents.getZoomFactor()
  siteInfo.openMenu(page, Math.round(x * zoom), Math.round(y * zoom))
}

/** Newest first. A mention of a deleted space has nowhere to open, so it is left out. */
function openableMentions(): Mention[] {
  const spaces = new Set(store.snapshot().profiles.map((profile) => profile.id))
  return (agentServer?.mentions() ?? []).filter((mention) => spaces.has(mention.profile))
}

// A page can change its title or address hundreds of times a second, and each state is a full copy.
const sendState = perFrame(() => {
  if (!win.isDestroyed()) win.webContents.send('state', appState())
})

function emit(): void {
  tabSaver.schedule()
  // Inspect mode belongs to one tab. Leaving that tab, or covering it, ends it.
  const inspected = inspector.tabId()
  if (inspected && (covered() || store.activeId !== inspected)) return inspector.end()
  const searched = finder.tabId()
  if (searched && (covered() || store.activeId !== searched || inspected)) return finder.end()
  sendState()
}

/** Once the user has picked, the note field needs the keyboard, so the window UI takes it back from the page. */
function onInspectChange(): void {
  if (inspector.state().phase === 'note') win.webContents.focus()
  emit()
}

/** A short confirmation in the window, such as "Sent to claude-code". */
function notify(text: string): void {
  if (!win.isDestroyed()) win.webContents.send('notice', text)
}

const activeTab = () => (store.activeId ? store.get(store.activeId) : undefined)

/** Sends the active tab: its address, title and the text the user selected. */
async function sendActiveTab(): Promise<void> {
  const tab = activeTab()
  if (!tab || covered()) return notify('Open a tab to send')
  if (!agentServer || agentsStopped) return notify('Agents are stopped')
  const wc = views.get(tab.id)?.webContents
  let selection = ''
  let detail = ''
  if (wc) {
    try {
      selection = await selectedText(wc)
    } catch (error) {
      console.error('could not read the selection', error)
      detail = ' (selection not read)'
    }
  }
  sendToAgent(win, agentServer, tab.profileId, { kind: 'tab', url: tab.url, title: tab.title, selection }, { notify, detail })
}

/** Turns inspect mode on for the active tab, or off. Nobody to send to means nothing to pick for. */
async function toggleInspect(): Promise<void> {
  if (inspector.state().phase !== 'off') return inspector.end()
  const tab = activeTab()
  const wc = frontPage()
  if (!tab || !wc) return notify('Open a tab to point at')
  if (!agentServer || agentsStopped) return notify('Agents are stopped')
  if (eligibleAgents(agentServer.agents(), tab.profileId).length === 0) return notify('No agent has access to this space')
  leavePageFullScreen()
  try {
    await inspector.start(wc, tab.id)
    wc.focus()
  } catch (error) {
    console.error('could not start inspect mode', error)
    notify('Could not inspect this page. Close DevTools on it first')
  }
}

/** Opens the find bar for the page in front. */
function startFind(): void {
  const wc = frontPage()
  if (!wc || !store.activeId) return notify('Open a tab to search it')
  leavePageFullScreen()
  inspector.end()
  finder.start(wc, store.activeId)
  win.webContents.focus()
}

const stepFind = (forward: boolean) => (finder.tabId() ? finder.step(forward) : startFind())

/** Puts the keyboard in the address field. Point and Find take its place, so they end. */
function focusAddress(): void {
  leavePageFullScreen()
  inspector.end()
  finder.end()
  addressFocus++
  win.webContents.focus()
  emit()
}

/** Sends the picked element, with the page address, the size of the page and the user's words. */
function sendInspected(note: string): void {
  const picked = inspector.picked()
  if (!picked || !agentServer) return
  if (agentsStopped) return notify('Agents are stopped')
  const { tabId, selector, target, viewport, url, title } = picked
  const tab = store.get(tabId)
  if (!tab) return
  const item = { kind: 'element' as const, url, title, selector, target, viewport, note }
  sendToAgent(win, agentServer, tab.profileId, item, { notify, onSent: () => inspector.end() })
}

/** True while Home or Devices covers the page area. */
const covered = (): boolean => homeOpen || devicesOpen

/** The page the user looks at. */
const frontPage = (): WebContents | undefined =>
  covered() || !store.activeId ? undefined : views.get(store.activeId)?.webContents

/** True while an agent that can use this tab runs a step. One that only waits for the user moves nothing. */
function agentWorksIn(id: string): boolean {
  const busy = new Set(agentServer?.agents().filter((agent) => agent.working).map((agent) => agent.client))
  return agentServer?.activeClients(id).some((client) => busy.has(client)) ?? false
}

const hostOf = (address: string): string => (URL.canParse(address) ? new URL(address).host : '')

/**
 * Only the page the user looks at may take the window. An agent must never move it: not from its own
 * tab, and not with a click in a shared one. Without focus, the window would come over another app.
 */
function fillsScreen(wc: WebContents): boolean {
  const id = store.activeId
  return !!id && wc === frontPage() && ownerOf(wc) === null && win.isFocused() && !agentWorksIn(id)
}

/** When the user last sent a page somewhere, so unsaved work in it gets a question also behind another tab. */
const sentByUser = new WeakMap<WebContents, number>()

/** An open box stops main, so the time it takes is not time that a page had to answer. */
let boxTime = 0
const answerClock = () => Date.now() - boxTime

const markSent = (wc: WebContents | undefined): void => void (wc && sentByUser.set(wc, answerClock()))

/** True once, and only while the page can still answer. No event tells that a reload or a step did nothing. */
function wasSent(wc: WebContents): boolean {
  const at = sentByUser.get(wc)
  sentByUser.delete(wc)
  return at !== undefined && answerClock() - at < ANSWER_MS
}

/** A page that does not answer ignores a reload, so it gets a new process. */
function reload(wc: WebContents | undefined, ignoringCache = false): void {
  if (!wc || frozen.end(wc)) return
  markSent(wc)
  if (ignoringCache) wc.reloadIgnoringCache()
  else wc.reload()
}

/** A menu click that acts on the page on screen, wherever the keyboard is. */
const onFrontPage = (run: (wc: WebContents) => void) => (): void => {
  const wc = frontPage()
  if (wc) run(wc)
}

/** The click of an agent would land in the picker, so none starts while an agent can use the tab. */
const pickElement = (wc: WebContents): void =>
  control() === 'agent' ? notify('Take over the tab to inspect it') : inspectElement(wc)

/** Zooms the page on screen, or snowy's own Home and Devices. `by` null gives the actual size. */
function zoomPage(by: 1 | -1 | null): void {
  const page = frontPage()
  if (!page) {
    const ui = win.webContents
    return ui.setZoomLevel(by === null ? 0 : ui.getZoomLevel() + by / 2)
  }
  // The error page covers this one, so a change would not show.
  if (problems.has(store.activeId!)) return
  zoomStep(page, by)
  emit()
}

function pageArea(): Rectangle {
  const { width, height } = win.getContentBounds()
  const left = sidebarShown ? GAP + SIDEBAR_W + GAP : GAP
  return { x: left, y: PAGE_TOP, width: width - left - GAP, height: height - PAGE_TOP - GAP }
}

/** Left of the window, out of sight. */
const parked = ({ width, height }: Size): Rectangle => ({ x: -width - 200, y: PAGE_TOP, width, height })

/**
 * The active tab fills the page area, unless Home is open. An agent tab stays visible but sits
 * left of the window, because Chromium drops mouse input for a hidden view. Other tabs are hidden.
 * A page that did not load is parked too, so snowy can say why, and a retry still finds the keyboard there.
 * A parked view keeps its size: Chromium gives its page no new size until it is on screen again.
 */
function layout(): void {
  // A page in full screen leaves it once another tab, Home or an error takes its place.
  pageFullScreen.keepOnly(problems.has(store.activeId ?? '') ? undefined : frontPage())
  const shown = pageArea()
  const { width, height } = win.getContentBounds()
  for (const [id, view] of views) {
    const front = id === store.activeId && !covered()
    const agent = store.get(id)?.owner != null
    const full = pageFullScreen.holds(view.webContents)
    view.setVisible(front || agent)
    view.setBounds(full ? { x: 0, y: 0, width, height } : front && !problems.has(id) ? shown : parked(view.getBounds()))
    // Only on screen, so a screenshot of an agent tab behind keeps its corners.
    view.setBorderRadius(front && !full ? PAGE_RADIUS : 0)
  }
  const front = frontPage()
  linkStatus.keep(pageFullScreen.holds(front) ? undefined : front, shown)
  if (!pageFullScreen.holds(front)) fullScreenNotice.clear()
  placeOverlay()
  signIn.check()
}

/** For what needs the sidebar or the toolbar, which a page in full screen hides. */
function leavePageFullScreen(): void {
  pageFullScreen.leave()
  layout()
}

const watchedAgentTab = (): WebContentsView | undefined => {
  // A hidden or minimized window has no viewer, so an agent click does not wait for the pointer glide.
  if (win.isDestroyed() || !win.isVisible()) return undefined
  const active = activeTab()
  return !covered() && active && active.owner !== null ? views.get(active.id) : undefined
}

let seenAttention = 0

/**
 * A new question, or an agent that starts to wait for a sign-in, bounces the Dock icon. The badge
 * counts them. Neither takes focus.
 */
function onAgentsChanged(): void {
  const waiting = agentServer?.agents().filter((agent) => agent.waiting).length ?? 0
  const count = (agentServer?.questions().length ?? 0) + waiting
  app.dock?.setBadge(count > 0 ? String(count) : '')
  if (count > seenAttention) app.dock?.bounce('informational')
  seenAttention = count
  syncThrottling()
  emit()
}

/** The pointer overlay covers the page area while the user looks at an agent's tab. */
function placeOverlay(): void {
  if (!overlay) return
  const wc = watchedAgentTab()?.webContents
  if (!wc || win.isMinimized()) return overlay.place(null)
  const { x, y } = win.getContentBounds()
  const area = pageArea()
  overlay.place({ ...area, x: x + area.x, y: y + area.y })
  overlay.send({ kind: 'busy', on: busyPages.has(wc.id) })
}

/**
 * A screenshot of a parked tab comes with the next frame of the window, and a still window draws none.
 * One all but clear pixel that keeps changing makes it draw. Repainting the page does not.
 */
function keepDrawing(): () => void {
  const pixel = new View()
  let odd = false
  const change = () => {
    odd = !odd
    pixel.setBackgroundColor(odd ? '#01000000' : '#02000000')
  }
  change()
  pixel.setBounds({ x: 0, y: 0, width: 1, height: 1 })
  win.contentView.addChildView(pixel)
  const timer = setInterval(change, 16)
  return () => {
    clearInterval(timer)
    if (!win.isDestroyed()) win.contentView.removeChildView(pixel)
  }
}

// The overlay hears only about the tab in front, so it can miss the end of an action. Main keeps the state.
const busyPages = new Set<number>()

/** A page that has not committed lists no entry, and its tab starts again with a plain load. */
function historyOf({ navigationHistory: history }: WebContents): SleepingHistory | null {
  // Not length(), which Chromium never gives as 0.
  const entries = history.getAllEntries()
  return entries.length > 0 ? { entries, index: history.getActiveIndex() } : null
}

/**
 * Gives a new page the history its tab had before it slept, and loads the entry it was on. Chromium
 * takes that page from its cache, however old it is, and puts back the scroll position and form text.
 */
function wake(wc: WebContents, past: SleepingHistory, fresh: boolean, historyChanged: () => void): void {
  const url = past.entries[past.index]?.url ?? ''
  const restored = wc.navigationHistory.restore(past)
  // An agent must never read the old copy, so the address loads again at once and the page state is lost.
  // A reload would stop at the "submit the form again" check on a page that came from a form.
  if (fresh) {
    // The load adds an entry after the restored one for the same page, so Back would do nothing once.
    wc.once('did-navigate', () => {
      const at = wc.navigationHistory.getActiveIndex()
      if (at !== past.index + 1) return
      wc.navigationHistory.removeEntryAtIndex(past.index)
      historyChanged()
    })
    return void wc.loadURL(url).catch(() => undefined)
  }
  restored.then(
    // A page in development changes while its tab sleeps. A reload after the restore keeps the scroll position.
    () => {
      if (localPort(url) !== null && !wc.isDestroyed() && wc.getURL() === url) wc.reload()
    },
    () => undefined
  )
}

/** A page of an agent, or one an agent can use now, is never the user's history. */
const recordable = (id: string): boolean => store.get(id)?.owner === null && (agentServer?.activeClients(id) ?? []).length === 0

/** A visit has no title yet: until the page gives one, Chromium makes it from the address. */
function recordVisit(id: string, raw: string, index: number, replaces?: string): void {
  reloading.delete(id)
  const tab = store.get(id)
  const url = historyUrl(raw)
  if (!tab || url === null || !recordable(id)) return void visited.delete(id)
  visited.set(id, { url, raw, index })
  setVisits(addVisit(visits, { url, title: '', profileId: tab.profileId, at: Date.now() }, replaces))
  historySaver.schedule()
}

/** A move inside a page: a pushState, a replaceState or a fragment. */
function recordInPage(id: string, wc: WebContents, raw: string): void {
  const history = wc.navigationHistory
  const index = history.getActiveIndex()
  const url = historyUrl(raw)
  if (url !== null && url === errorPages.get(id)) return void visited.delete(id)
  const last = visited.get(id)
  if (last && url === last.url) return void visited.set(id, { url, raw, index })
  // replaceState keeps the place. So does a push once Chromium holds its 50 entries, but then the last page is the one before.
  const swapped = last && index === last.index && !(index > 0 && history.getEntryAtIndex(index - 1)?.url === last.raw)
  recordVisit(id, raw, index, swapped ? last.url : undefined)
}

/**
 * Page views have a sandbox, and no preload gives them anything, so a page cannot reach the app's IPC.
 * An agent tab keeps running in the background, so its throttling is off. It also takes no focus
 * on a navigation and opens no dialog over the window.
 */
const pagePreferences = ({ profileId, owner }: Pick<Tab, 'profileId' | 'owner'>, behind = false): WebPreferences => ({
  partition: `persist:${profileId}`,
  sandbox: true,
  contextIsolation: true,
  backgroundThrottling: owner === null,
  // A tab made behind must not take the keyboard when its page arrives.
  focusOnNavigation: owner === null && !behind,
  disableDialogs: owner !== null,
  // Electron would take the window to full screen itself. See PageFullScreen.
  disableHtmlFullscreenWindowResize: true,
  // disableDialogs does not stop window.print().
  ...(owner !== null && { preload: join(__dirname, '../preload/agent-page.js'), nodeIntegrationInSubFrames: true })
})

/** The load of a form that opens a new tab. */
const formLoad = ({ contentType, boundary, data }: PostBody): LoadURLOptions => ({
  postData: data,
  extraHeaders: `content-type: ${contentType}${boundary ? `; boundary=${boundary}` : ''}`
})

/** `fresh` asks the server again when the tab wakes from sleep. `popup` is for a tab that a page opened, `behind` for one made behind. */
function ensureView(id: string, fresh = false, popup?: Popup, behind = false): WebContentsView | undefined {
  const existing = views.get(id)
  if (existing) return existing
  const tab = store.get(id)
  if (!tab) return undefined
  const again = tab.sleeping ? historyUrl(tab.url) : null
  if (again !== null) reloading.set(id, again)
  // The spare was made to take the keyboard, so a tab made behind loads its own.
  const startPage = tab.owner === null && !popup && !behind && !asleep.has(id) && sameUrl(tab.url, NEW_TAB_URL)
  const ready = startPage ? spare.take(tab.profileId) : null
  const view =
    ready?.view ?? new WebContentsView(popup?.page ? { webContents: popup.page } : { webPreferences: pagePreferences(tab, behind) })
  const wc = view.webContents
  wc.setAudioMuted(tab.muted)
  wc.on('audio-state-changed', ({ audible }) => {
    if (store.update(id, { audible })) emit()
  })
  downloads.watch(wc)
  wc.on('context-menu', (_e, params) => {
    if (wc !== frontPage()) return
    const items = pageMenu(wc, params, {
      save: downloads.mediaMenu(wc, params),
      openTab: (url) => openUrlTab(url, false),
      copyText: (text) => clipboard.writeText(text),
      step: (by) => stepByUser(id, by),
      reload: () => reload(wc)
    })
    Menu.buildFromTemplate(items).popup({ window: win })
  })
  siteInfo.watch(wc)
  signIn.watch(wc)
  pageLogs.watch(wc, () => agentServer?.activeClients(id) ?? [])
  const named = (title: string, explicitSet: boolean) => {
    if (store.update(id, { title })) emit()
    // A late title can belong to another page.
    const tab = store.get(id)
    const url = visited.get(id)?.url
    if (explicitSet === false || !tab || !url || historyUrl(wc.getURL()) !== url || !recordable(id)) return
    setVisits(nameVisit(visits, tab.profileId, url, title))
    historySaver.schedule()
  }
  wc.on('page-title-updated', (_e, title, explicitSet) => named(title, explicitSet))
  wc.on('found-in-page', (_e, result) => finder.found(wc, result))
  wc.on('enter-html-full-screen', () => {
    // Refused here and not at the permission: Chromium has told the page yes by then, and it would stay stuck.
    if (!fillsScreen(wc)) return void exitPage(wc)
    inspector.end()
    finder.end()
    pageFullScreen.enter(wc)
    layout()
    fullScreenNotice.start(hostOf(wc.getURL()))
  })
  wc.on('leave-html-full-screen', () => {
    if (pageFullScreen.left(wc)) layout()
  })
  // A click in the page takes the keyboard from the address field. A tab behind cannot be clicked.
  wc.on('focus', () => {
    if (id === store.activeId && !covered()) suggestions.dismiss()
  })
  // An agent's own tab never shows its links, also while the user watches it. A video alone on the screen shows none.
  linkStatus.watch(wc, () => store.get(id)?.owner === null && wc === frontPage() && !pageFullScreen.holds(wc))
  const failed = (code: string, url: string, crashed: boolean) => {
    frozen.forget(wc)
    problems.set(id, { id: ++lastProblem, code, url: withoutLogin(url), crashed })
    layout()
    emit()
  }
  const historyChanged = watchNavigation(wc, {
    loading(loading) {
      // Only a change goes to the window.
      if (views.get(id) !== view || store.get(id)?.loading === loading) return
      store.update(id, { loading })
      emit()
    },
    moved: emit
  })
  wc.on('did-fail-load', (_e, code, name, url, isMainFrame) => {
    // ERR_ABORTED: the user stopped the load, or another load took its place.
    if (!isMainFrame || code === -3) return
    visited.delete(id)
    // Chromium moves to the address that failed, but sends no did-navigate for it.
    const source = localPort(store.get(id)?.url ?? '') === localPort(url) ? {} : { source: null }
    store.update(id, { url, title: '', favicon: null, ...source })
    failed(name, url, false)
  })
  // The question covers the page like a failed load, so it waits on a tab that is not in front.
  frozen.watch(wc, (on) => {
    if (on) {
      // A tab that closed has nothing to ask, and a failed load has its own screen.
      if (views.get(id) !== view || problems.has(id)) return
      problems.set(id, { id: ++lastProblem, code: '', url: withoutLogin(wc.getURL()), crashed: false, hung: true })
    } else if (!problems.get(id)?.hung || !problems.delete(id)) return
    layout()
    emit()
  })
  wc.on('render-process-gone', (_e, { reason }) => {
    if (frozen.gone(wc)) return
    // The process of a page that closes ends too.
    if (reason !== 'clean-exit' && views.get(id) === view && !fallingAsleep.has(id)) failed(reason, wc.getURL(), true)
  })
  const arrived = (address: string, httpResponseCode: number) => {
    // Chromium gives the event of a source view the address of the page itself.
    const url = wc.getURL() === `view-source:${address}` ? wc.getURL() : address
    loaded.add(wc)
    siteInfo.arrived(wc, url)
    frozen.forget(wc)
    if (problems.delete(id)) {
      layout()
      emit()
    }
    finder.reset(wc)
    replaced.delete(id)
    // The title of the new history entry, so a page with no title does not keep the one before it.
    const history = wc.navigationHistory
    const title = history.getEntryAtIndex(history.getActiveIndex())?.title ?? ''
    if (httpResponseCode >= 400) {
      visited.delete(id)
      errorPages.set(id, historyUrl(url) ?? '')
    } else {
      errorPages.delete(id)
      const address = historyUrl(url)
      // Kept in `visited` all the same, so a late title and a move inside the page work as usual.
      if (address !== null && reloading.get(id) === address) visited.set(id, { url: address, raw: url, index: history.getActiveIndex() })
      else recordVisit(id, url, history.getActiveIndex())
    }
    // A repo label belongs to one port, so a move to another port drops it.
    const moved = localPort(store.get(id)?.url ?? '') !== localPort(url)
    if (!store.update(id, moved ? { url, title, source: null } : { url, title })) return
    refreshSource(id)
    emit()
  }
  wc.on('did-navigate', (_e, url, httpResponseCode) => {
    capturing.delete(wc)
    arrived(url, httpResponseCode)
    spare.visited(tab.profileId, url)
  })
  // A page with unsaved work asks to stay. Without this, Electron cancels the load and says nothing.
  wc.on('will-prevent-unload', (event) => {
    if (fallingAsleep.delete(id) || unanswered.delete(id)) return void lastActive.set(id, Date.now())
    const closes = closing.settle(id)
    if (store.get(id)?.owner !== null) return event.preventDefault()
    const host = hostOf(wc.getURL())
    const behind = covered() || store.activeId !== id
    // Only what the user did takes them to the page. A page that moves by itself, or an agent that moves it,
    // must not take the screen or open a window, so the page stays.
    if (!wasSent(wc) && !closes && (behind || !win.isFocused() || agentWorksIn(id))) {
      return notify(`${host || 'A page'} has unsaved changes, so it did not move on`)
    }
    // The user must see the page that the question is about.
    const front = { id: store.activeId, home: homeOpen, devices: devicesOpen }
    if (behind) showTab(store.get(id))
    const opened = Date.now()
    const response = dialog.showMessageBoxSync(win, {
      type: 'question',
      message: `Leave ${host || 'this page'}?`,
      detail: 'Changes you made may not be saved.',
      buttons: ['Leave', 'Stay'],
      defaultId: 1,
      cancelId: 1
    })
    boxTime += Date.now() - opened
    if (response !== 0) return
    event.preventDefault()
    // What the user was on before the question comes back.
    if (!behind) return
    if (front.id) store.activate(front.id)
    homeOpen = front.home
    devicesOpen = front.devices
    refresh()
  })
  wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
    if (!isMainFrame) return
    if (store.update(id, { url })) emit()
    recordInPage(id, wc, url)
  })
  wc.on('page-favicon-updated', (_e, icons) => {
    if (store.update(id, { favicon: icons[0] ?? null })) emit()
  })
  wc.setWindowOpenHandler(({ url, postBody, referrer, disposition }) => {
    const current = store.get(id)
    // A popup from an agent tab is dropped, so an agent never opens a tab in front of the user.
    if (!current || current.owner !== null) return { action: 'deny' }
    // Only an agent can click in a shared tab that is not on screen, so its popup stays behind.
    const watched = id === store.activeId && !covered()
    // Cmd+click and a middle click ask for a new tab, and to stay on this page.
    const behind = disposition === 'background-tab'
    const front = watched && !behind
    // The opener fills these pages itself, or sends a form to them, so the tab must get the real page.
    // An address that Chromium refuses comes as about:blank#blocked.
    if (/^(about:blank$|blob:)/i.test(url) || (canLoadAgain(url) && postBody)) {
      const load: LoadURLOptions = { httpReferrer: referrer, ...(postBody ? formLoad(postBody) : {}) }
      return {
        action: 'allow',
        outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences: pagePreferences(current, !front) },
        createWindow: (options) =>
          openPopup(current, url, front, { page: (options as { webContents?: WebContents }).webContents, load })
      }
    }
    if (watched && /^(mailto|tel|sms|facetime):/i.test(url)) {
      permissions
        .get(wc.session)
        ?.mayOpenApp(wc.getURL(), url)
        .then((yes) => (yes ? shell.openExternal(url) : undefined))
        .catch((error: unknown) => console.error('snowy: open in another app', error))
    }
    const target = canLoadAgain(url) ? toUrl(url) : null
    if (!target) return { action: 'deny' }
    if (front) openTab(target, current.profileId, current.groupId, true)
    else openBehind(target, current.profileId, current.groupId, { reuse: !behind, opener: id })
    return { action: 'deny' }
  })
  // window.close() in the page destroys it and leaves a dead view, so the tab closes like any other.
  wc.once('destroyed', () => {
    // Not when snowy destroyed the view itself, or quits.
    if (views.get(id) !== view || quitting || win.isDestroyed()) return
    views.delete(id)
    win.contentView.removeChildView(view)
    if (fallingAsleep.has(id) || unanswered.has(id)) fellAsleep(id)
    else closeTab(id, true, store.get(id)?.owner === null)
  })
  // Before the view is added: later, a view that is hidden or parked gives its page no size.
  view.setBounds(parked(tab.owner === null ? pageArea() : AGENT_VIEWPORT))
  win.contentView.addChildView(view)
  views.set(id, view)
  // A spare or a pop-up page can be in the middle of its load, with the start of it already past.
  store.update(id, { sleeping: false, loading: wc.isLoadingMainFrame() })
  syncThrottling()
  layout()
  problems.delete(id)
  const past = asleep.get(id)
  asleep.delete(id)
  if (past) wake(wc, past, fresh, historyChanged)
  else if (ready) {
    // A spare that still loads sends its events to the tab. One that is there already sends none.
    // Not length(), which counts the empty entry of a page that has shown nothing.
    if (wc.navigationHistory.getAllEntries().length > 0) {
      arrived(wc.getURL(), 200)
      named(wc.getTitle(), true)
      store.update(id, { favicon: ready.favicon })
    }
  } else if (!popup?.page) void wc.loadURL(store.loadAddress(tab), popup?.load).catch(() => undefined)
  return view
}

/** What a page opened: the page Chromium made for it, or how to load it when there is none. */
type Popup = { page: WebContents | undefined; load: LoadURLOptions }

/** Opens a pop-up as a tab next to its opener. With `front` false it stays behind the page the user reads. */
function openPopup(opener: Tab, url: string, front: boolean, popup: Popup): WebContents {
  const tab = store.open(url, opener.profileId, opener.groupId, false, { activate: front, opener: front ? undefined : opener.id })
  const view = tab && ensureView(tab.id, false, popup, !front)
  if (!view) throw new Error('No space for the pop-up')
  lastActive.set(tab.id, Date.now())
  if (front) showActive()
  else emit()
  return view.webContents
}

/** Looks up the repo and branch behind a localhost tab. It runs off the main loop, and the sidebar updates when the answer comes. */
function refreshSource(id: string): void {
  const port = localPort(store.get(id)?.url ?? '')
  if (port === null) {
    if (store.get(id)?.source && store.update(id, { source: null })) emit()
    return
  }
  lookupLocal(port).then(
    (source) => {
      const tab = store.get(id)
      if (!tab || localPort(tab.url) !== port || sameSource(tab.source, source)) return
      store.update(id, { source })
      emit()
    },
    (error: unknown) => console.error('snowy: local server lookup', error)
  )
}

function destroyView(id: string): void {
  const view = views.get(id)
  if (!view) return
  views.delete(id)
  win.contentView.removeChildView(view)
  view.webContents.close()
}

/** Drops the page of a tab that is gone, and all that main keeps for it. */
function forgetTab(id: string): void {
  destroyView(id)
  lastActive.delete(id)
  replaced.delete(id)
  problems.delete(id)
  visited.delete(id)
  reloading.delete(id)
  errorPages.delete(id)
  asleep.delete(id)
  fallingAsleep.delete(id)
  unanswered.delete(id)
  closing.settle(id)
  agentServer?.tabClosed(id)
}

/** `focus` is false when an agent caused the change, so the keyboard stays where the user types. */
function showActive(focus = true): void {
  const id = store.activeId
  // With only pinned tabs left none is in front, and Home stands in the empty page area.
  homeOpen = !id && store.snapshot().tabs.some((tab) => tab.pinned)
  devicesOpen = false
  if (shownId && shownId !== id) lastActive.set(shownId, Date.now())
  shownId = id
  if (id) {
    const view = ensureView(id)
    layout()
    if (focus) view?.webContents.focus()
    lastActive.set(id, Date.now())
    refreshSource(id)
  } else {
    layout()
    // The page that had the keyboard is gone.
    if (homeOpen && focus) win.webContents.focus()
  }
  spare.schedule()
  emit()
}

/** Shows the active tab, unless Home or Devices covers the page area. Then the tab stays behind it. */
function refresh(focus = true): void {
  if (!covered()) return showActive(focus)
  layout()
  spare.schedule()
  emit()
}

function openTab(url: string, profileId: string, groupId: string, reuse: boolean): void {
  if (store.open(url, profileId, groupId, reuse)) showActive()
}

/** Loads a tab and leaves the user where they are. A new one goes next to `opener`, or last. */
function openBehind(url: string, profileId: string, groupId: string, { reuse = false, opener }: { reuse?: boolean; opener?: string } = {}): void {
  const tab = store.open(url, profileId, groupId, reuse, { activate: false, opener })
  if (!tab) return
  ensureView(tab.id, false, undefined, true)
  lastActive.set(tab.id, Date.now())
  emit()
}

function closeTab(id: string, keep = true, focus = true): void {
  const wasActive = id === store.activeId
  if (!store.close(id, keep)) return
  forgetTab(id)
  if (wasActive) refresh(focus)
  else emit()
}

/**
 * A close by the user. A page with unsaved work can refuse it, see will-prevent-unload. An agent's tab cannot.
 * A pinned tab does not close.
 */
function closeByUser(id: string): void {
  if (store.get(id)?.pinned) return leavePinned(id)
  if (closing.has(id)) return
  const wc = views.get(id)?.webContents
  // A sleeping, crashed or failed page has nothing to lose.
  if (!wc || store.get(id)?.owner !== null || problems.has(id)) return closeTab(id)
  fallingAsleep.delete(id)
  unanswered.delete(id)
  closing.ask(id, wc, () => closeTab(id))
}

/** The agents that run a call or wait. */
const busyAgents = () => new Set(agentServer?.agents().filter((a) => a.step || a.waiting).map((a) => a.client))

/**
 * A tab with sound, or one that got the screen, camera or microphone, so a call does not end.
 * Or a shared tab while its agent runs a call or waits.
 */
const inUse = (id: string, wc: WebContents, busy: Set<string>): boolean =>
  capturing.has(wc) || wc.isCurrentlyAudible() || (agentServer?.sharedWith(id).some((client) => busy.has(client)) ?? false)

/**
 * Puts these tabs of the user to sleep, to find the ones with unsaved work: only a close asks a page.
 * Those refuse and stay as they are. Gives their ids. A page in use or recording is left alone, and not
 * checked. Only for after the user said yes to the close.
 */
async function unsavedAmong(ids: string[]): Promise<string[]> {
  checkingPages++
  const busy = busyAgents()
  const recording = recorder.state()?.tabId
  const refused = await Promise.all(
    ids.map(async (id) => {
      const wc = views.get(id)?.webContents
      const tab = store.get(id)
      // A page that cannot load again would be lost by the question itself.
      if (!wc || tab?.owner !== null || !canLoadAgain(tab.url) || problems.has(id) || closing.has(id)) return []
      if (id === recording || inUse(id, wc, busy)) return []
      markFallingAsleep(id, wc)
      const refused = await refusesToClose(wc)
      // With no answer the mark for sleep moves aside, so a later crash still shows and the tab can sleep again.
      const past = fallingAsleep.get(id) ?? null
      if (refused === null && fallingAsleep.delete(id)) unanswered.set(id, past)
      return refused ? [id] : []
    })
  )
  checkingPages--
  return refused.flat()
}

const self = { pid: process.pid, uid: process.getuid!() }

/** The local servers of a group that snowy may stop now, each still in the repo its label names. */
async function stoppableServers(groupId: string) {
  const found = await Promise.all(
    groupServers(store.snapshot().tabs, groupId).map(async ({ port, source }) => {
      try {
        const now = await findStoppable(runProgram, port, self)
        return now && basename(now.root) === source.repo ? { port, root: now.root, source } : null
      } catch (error) {
        console.error('snowy: local server lookup', error)
        return null
      }
    })
  )
  return found.filter((server) => server !== null)
}

async function stopAndReport(server: { port: number; root: string }): Promise<void> {
  const stillRuns = () => notify(`The server on :${server.port} still runs`)
  try {
    if (!(await stopServer(runProgram, server, self, (pid, signal) => process.kill(pid, signal), sleep))) stillRuns()
  } catch (error) {
    console.error('snowy: local server stop', error)
    stillRuns()
  }
}

/**
 * Closes the tabs of a group. It asks first about a local server that only this group shows, and about tabs
 * that Reopen cannot bring back. After that, it asks about unsaved work.
 */
async function closeGroup(id: string): Promise<void> {
  const servers = await stoppableServers(id)
  const { groups, tabs } = store.snapshot()
  const name = groups.find((group) => group.id === id)?.name
  const count = tabs.filter((tab) => tab.groupId === id && !tab.pinned).length
  const losesTabs = count > CLOSED_LIMIT
  let stop = false
  if (servers.length || losesTabs) {
    const detail = servers.map(({ port, source }) => serverLine(port, source))
    if (losesTabs) detail.push(`Reopen can bring back only ${CLOSED_LIMIT} of its ${count} tabs.`)
    const buttons = servers.length
      ? [`Close and Stop Server${servers.length === 1 ? '' : 's'}`, 'Close Only', 'Cancel']
      : ['Close Group', 'Cancel']
    const cancelId = buttons.length - 1
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      message: `Close the group "${name}"?`,
      detail: detail.join('\n'),
      buttons,
      defaultId: losesTabs ? cancelId : cancelId - 1,
      cancelId
    })
    if (response === cancelId) return
    stop = servers.length > 0 && response === 0
  }
  const unsaved = await unsavedAmong(store.snapshot().tabs.filter((tab) => tab.groupId === id && !tab.pinned).map((tab) => tab.id))
  if (unsaved.length) {
    showTab(store.get(unsaved[0]!))
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      message: `Close the group "${name}"?`,
      detail: unsavedLine(unsaved.length),
      buttons: ['Close Group', 'Cancel'],
      defaultId: 1,
      cancelId: 1
    })
    if (response === 1) return
  }
  // Read again: an agent can open a tab on one of these ports while the box is up.
  const unused = new Set(groupServers(store.snapshot().tabs, id).map((server) => server.port))
  const wasActive = store.activeId
  const gone = store.closeGroup(id)
  if (!gone) return
  gone.forEach(forgetTab)
  if (wasActive && gone.includes(wasActive)) refresh()
  else emit()
  if (stop) await Promise.all(servers.filter((server) => unused.has(server.port)).map(stopAndReport))
}

function reopen(profileId: string, count: number): void {
  if (store.reopen(profileId, count).length) showActive()
}

/** The address for typed text. Says so when snowy does not open it, such as `ftp://a.com`. */
function typedUrl(input: string): string | null {
  const url = toUrl(input)
  if (!url && input.trim()) notify('snowy cannot open this address')
  return url
}

/** Opens a tab next to the active one, in its space and group. */
function openUrlTab(url: string, reuse = true): void {
  const profileId = store.activeProfileId()
  openTab(url, profileId, activeTab()?.groupId ?? `${profileId}-main`, reuse)
}

const newTab = () => openUrlTab(NEW_TAB_URL, false)

/** Links from other apps that came before the window could show them. Null once it can. */
let waitingLinks: string[] | null = []

/** Opens an address that another app sent, in the space in front. */
function openLink(url: string): void {
  if (waitingLinks) return void waitingLinks.push(url)
  if (win.isMinimized()) win.restore()
  openUrlTab(url)
}

// Not after whenReady: the link that starts the app comes before it.
app.on('open-url', (event, url) => {
  event.preventDefault()
  if (/^https?:/i.test(url)) openLink(url)
})
// macOS gives the default browser the HTML files too.
app.on('open-file', (event, path) => {
  event.preventDefault()
  if (/\.x?html?$/i.test(path)) openLink(pathToFileURL(path).href)
})

/** macOS asks the user itself. A second request while it asks fails, so each call makes one. */
function setDefaultBrowser(): void {
  const scheme = ['http', 'https'].find((name) => !app.isDefaultProtocolClient(name))
  if (scheme) app.setAsDefaultProtocolClient(scheme)
  else notify('snowy is your default browser')
}

/** The tabs of the space in front, in the order of the sidebar. */
function spaceTabs(): Tab[] {
  const { groups, tabs } = store.snapshot()
  const profileId = store.activeProfileId()
  return [
    ...tabs.filter((tab) => tab.profileId === profileId && tab.pinned),
    ...groups
      .filter((group) => group.profileId === profileId)
      .flatMap((group) => tabs.filter((tab) => tab.groupId === group.id && !tab.pinned))
  ]
}

/**
 * A close of the pinned tab in front. The user goes to the unpinned tab of theirs that they used last,
 * or to Home when the space has none. The pinned page stays loaded.
 */
function leavePinned(id: string): void {
  // Behind another tab, Home or Devices it is not on screen, so there is nothing to leave.
  if (id !== store.activeId || covered()) return
  const used = (other: Tab) => lastActive.get(other.id) ?? 0
  const [next] = spaceTabs()
    .filter((other) => !other.pinned && other.owner === null)
    .sort((a, b) => used(b) - used(a))
  if (next) return showTab(next)
  homeOpen = true
  refresh()
  win.webContents.focus()
}

function showTab(tab: Tab | undefined): void {
  if (tab && store.activate(tab.id)) showActive()
}

/** 9 is the last tab, as in other browsers. */
const goToTab = (n: number) => showTab(spaceTabs().at(n === 9 ? -1 : n - 1))

function stepTab(by: 1 | -1): void {
  const tabs = spaceTabs()
  const at = tabs.findIndex((tab) => tab.id === store.activeId)
  showTab(tabs[(at + by + tabs.length) % tabs.length])
}

function sleepIdleTabs(): void {
  const busy = busyAgents()
  for (const [id, view] of views) {
    const tab = store.get(id)
    if (id === store.activeId || !tab || tab.owner !== null || !canLoadAgain(tab.url)) continue
    if (fallingAsleep.has(id) || closing.has(id)) continue
    // Sleep would close the developer tools and lose what the user does in them.
    if (inUse(id, view.webContents, busy) || view.webContents.isDevToolsOpened()) lastActive.set(id, Date.now())
    if (Date.now() - (lastActive.get(id) ?? 0) < SLEEP_AFTER_MS) continue
    markFallingAsleep(id, view.webContents)
    // A page with unsaved work refuses, and stays awake. See will-prevent-unload.
    view.webContents.close({ waitForBeforeUnload: true })
  }
  spare.dropOld()
  // An expired grant fires no event.
  syncThrottling()
}

/** Keeps the history of a page that is about to close for sleep. */
function markFallingAsleep(id: string, wc: WebContents): void {
  fallingAsleep.set(id, historyOf(wc))
}

/** The page of a tab closed to sleep. The user can come back to the tab just before that. */
function fellAsleep(id: string): void {
  const past = fallingAsleep.get(id) ?? unanswered.get(id)
  fallingAsleep.delete(id)
  unanswered.delete(id)
  if (past) asleep.set(id, past)
  store.update(id, { sleeping: true, loading: false })
  if (id === store.activeId && !checkingPages) refresh()
  else emit()
}

/** The agents that no stop holds back. */
const ableAgents = () => (agentsStopped ? [] : (agentServer?.agents() ?? []).filter((agent) => !agent.stopped))

/** A tab of the user runs at full speed while an agent that has it can use it. */
function syncThrottling(): void {
  const able = new Set(ableAgents().map((a) => a.client))
  for (const [id, view] of views) {
    const wc = view.webContents
    // A view has no page while snowy quits.
    if (!wc || store.get(id)?.owner !== null) continue
    const throttled = !agentServer?.sharedWith(id).some((client) => able.has(client))
    if (wc.backgroundThrottling !== throttled) wc.backgroundThrottling = throttled
  }
}

/** Writes the whole activity log to a file the user picks. */
async function saveActivity(): Promise<void> {
  // en-CA writes a date as YYYY-MM-DD, in local time.
  const day = new Intl.DateTimeFormat('en-CA').format(new Date())
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: join(downloadsDir(), `snowy-activity-${day}.json`)
  })
  if (canceled || !filePath) return
  try {
    writeFileAtomic(filePath, JSON.stringify(agentServer?.activity() ?? [], null, 2))
  } catch (error) {
    notify(`Could not save the activity: ${(error as Error).message}`)
  }
}

const fromChrome = (e: { sender: WebContents }) => e.sender === win.webContents

/** Listens to the window UI only. An event from any other page is dropped. */
function onChrome(channel: string, run: (...args: unknown[]) => void): void {
  ipcMain.on(channel, (e, ...args) => {
    if (fromChrome(e)) run(...args)
  })
}

const rootsFile = () => join(app.getPath('userData'), 'files-roots.json')
let fileRoots: string[] = []

/** The folders the Files panel may show. A folder is stored as its real path, so a symlink cannot escape it. */
async function loadRoots(): Promise<void> {
  const saved = readJson(rootsFile())
  const wanted = Array.isArray(saved) ? saved.filter(isStr) : [downloadsDir()]
  // A folder on a disk that is not mounted keeps its saved path, so it is still there next time.
  fileRoots = await Promise.all(wanted.map((path) => realpath(path).catch(() => path)))
}

const saveRoots = () => writeFileAtomic(rootsFile(), JSON.stringify(fileRoots))

/** Opens what an agent mentioned, and its links, as tabs in its space. The first one comes to the front, unless all stay `behind`. */
function openMention(mention: Mention, behind: boolean): void {
  const group = `${mention.profile}-main`
  const urls = [mention.url, ...mention.links.map((link) => link.url)]
  const tabs = urls.flatMap((url, index) => {
    const tab = store.open(url, mention.profile, group, !behind, { activate: !behind && index === 0 })
    return tab ? [tab] : []
  })
  // Load every tab now, so the sidebar shows titles. The sleep timer counts from here.
  for (const tab of tabs) {
    ensureView(tab.id, false, undefined, behind)
    lastActive.set(tab.id, Date.now())
  }
  if (behind) emit()
  else showActive()
}

const openFileTab = (path: string): void => openUrlTab(pathToFileURL(path).href)

/** The source of a page opens right after it, in its space and group. */
function openSourceTab(page: Tab, url: string): void {
  const beside = store.snapshot().tabs.filter((tab) => tab.groupId === page.groupId)
  const next = beside[beside.findIndex((tab) => tab.id === page.id) + 1]?.id ?? null
  const tab = store.open(url, page.profileId, page.groupId, false)
  if (!tab) return
  store.move(tab.id, next)
  showActive()
}

const fileActions = new FileActions({
  win: () => win,
  front() {
    const wc = frontPage()
    const tab = activeTab()
    return wc && tab && !problems.has(tab.id) ? { tab, wc } : undefined
  },
  downloads,
  downloadsDir,
  openTab: openFileTab,
  openSource: openSourceTab,
  notify
})

function togglePalette(): void {
  const snapshot = store.snapshot()
  const names = Object.fromEntries(snapshot.profiles.map((profile) => [profile.id, profile.name]))
  const recent = (id: string) => (id === store.activeId ? Infinity : (lastActive.get(id) ?? 0))
  // The list goes to the command bar in its address, so each title and address is cut to keep that loadable.
  const tabs = snapshot.tabs
    .toSorted((a, b) => recent(b.id) - recent(a.id))
    .map((tab) => ({
      id: tab.id,
      title: tab.title.slice(0, 200),
      url: tab.url.slice(0, 300),
      profile: names[tab.profileId] ?? tab.profileId
    }))
  const available = availableCommands({
    canReopen: (snapshot.closedCount[store.activeProfileId()] ?? 0) > 0,
    canOpenLast: openableMentions().length > 0,
    agentsStopped
  })
  palette.toggle(win, { tabs, available, colors: paletteOf(look.get()) })
}

function runPaletteAction(action: PaletteAction): void {
  if (action.type === 'activate') {
    if (store.activate(action.tabId)) showActive()
    return
  }
  if (action.type === 'open') {
    const url = toUrl(action.input)
    if (url) openUrlTab(url)
    return
  }
  if (action.name === 'new-tab') newTab()
  else if (action.name === 'reopen-tab') reopen(store.activeProfileId(), 1)
  else if (action.name === 'open-last') {
    const [last] = openableMentions()
    if (last) openMention(last, false)
  } else if (action.name === 'home') {
    homeOpen = true
    devicesOpen = false
    layout()
    emit()
  } else setAgentsStopped(action.name === 'stop-agents')
}

/** Accepts only the three action shapes the command bar sends. */
function parsePaletteAction(value: unknown): PaletteAction | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (v['type'] === 'open' && isStr(v['input'])) return { type: 'open', input: v['input'] }
  if (v['type'] === 'activate' && isStr(v['tabId'])) return { type: 'activate', tabId: v['tabId'] }
  if (v['type'] === 'command' && isStr(v['name']) && Object.hasOwn(COMMANDS, v['name'])) {
    return { type: 'command', name: v['name'] as CommandName }
  }
  return null
}

/** The bookmarks and visited pages that match the text, for the command bar and the address field. */
function matches(query: string): PaletteMatches {
  const text = query.slice(0, 200)
  const found = searchBookmarks(bookmarks, text, 4)
  // Left out before the limit, so an open tab or a bookmark does not take the place of another page.
  const skip = new Set([...spaceTabs(), ...found].flatMap(({ url }) => historyUrl(url) ?? []))
  return { bookmarks: found, history: searchHistory(visits, store.activeProfileId(), text, skip, 5) }
}

function wirePaletteIpc(): void {
  // The command bar asks for matches as the user types. The lists are too big to send in its address.
  ipcMain.handle('palette:search', (e, query) =>
    palette.owns(e.sender) && isStr(query) ? matches(query) : { bookmarks: [], history: [] }
  )
  ipcMain.handle('suggestions:search', (e, query) =>
    fromChrome(e) && isStr(query) ? matches(query) : { bookmarks: [], history: [] }
  )
  ipcMain.on('palette:close', (e) => {
    if (palette.owns(e.sender)) palette.close()
  })
  ipcMain.on('palette:run', (e, raw) => {
    if (!palette.owns(e.sender)) return
    const action = parsePaletteAction(raw)
    palette.close()
    if (action) runPaletteAction(action)
  })
}

function wireFilesIpc(): void {
  ipcMain.handle('files:roots', (e) => (fromChrome(e) ? fileRoots : []))
  ipcMain.handle('files:add-root', async (e) => {
    if (!fromChrome(e)) return fileRoots
    const picked = await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
    const first = picked.canceled ? undefined : picked.filePaths[0]
    if (first) {
      const real = await realpath(first)
      if (!fileRoots.includes(real)) fileRoots = [...fileRoots, real]
      saveRoots()
    }
    return fileRoots
  })
  ipcMain.handle('files:remove-root', (e, root) => {
    if (!fromChrome(e) || !isStr(root)) return fileRoots
    fileRoots = fileRoots.filter((path) => path !== root)
    saveRoots()
    return fileRoots
  })
  ipcMain.handle('files:list', async (e, dir) =>
    fromChrome(e) && isStr(dir) && (await isInside(fileRoots, dir)) ? listDir(dir).catch(() => []) : []
  )
  ipcMain.handle('files:search', async (e, root, query) =>
    fromChrome(e) && isStr(root) && isStr(query) && fileRoots.includes(root) ? searchFiles(root, query) : []
  )
  onChrome('files:open', async (path) => {
    if (isStr(path) && (await isInside(fileRoots, path))) fileActions.openPath(path)
  })
  // Showing a file in Finder changes nothing, so any existing absolute path is fine, including a typed file: tab.
  onChrome('files:reveal', (path) => {
    if (isStr(path) && isAbsolute(path) && existsSync(path)) shell.showItemInFolder(path)
  })
}

async function confirmDelete(message: string, detail: string): Promise<boolean> {
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    message,
    detail: `${detail} This cannot be undone.`,
    buttons: ['Cancel', 'Delete'],
    defaultId: 0,
    cancelId: 0
  })
  return response === 1
}

async function clearHistory(): Promise<void> {
  if (await confirmDelete('Clear the history?', 'The visited pages of all spaces are removed.')) removeVisits(() => true, true)
}

/** Shows the History view. The sidebar comes back if it is hidden, and takes the keyboard. */
function showHistory(): void {
  leavePageFullScreen()
  historyAsked++
  if (!sidebarShown) setSidebar(true)
  // The Devices list takes the place of the other sidebar views.
  if (devicesOpen) {
    devicesOpen = false
    refresh(false)
  }
  win.webContents.focus()
  emit()
}

/** Deleting a space removes its tabs and history and wipes its logins and cookies, so it asks first. */
async function deleteSpace(id: string): Promise<void> {
  const space = store.snapshot().profiles.find((p) => p.id === id)
  if (!space || store.snapshot().profiles.length < 2) return
  const tabs = store.snapshot().tabs.filter((tab) => tab.profileId === id).length
  const message = `Delete the space "${space.name}"?`
  const detail = `Its ${tabs} open tab${tabs === 1 ? '' : 's'}, logins, cookies and history are removed.`
  if (!(await confirmDelete(message, detail))) return
  const unsaved = await unsavedAmong(store.snapshot().tabs.filter((tab) => tab.profileId === id).map((tab) => tab.id))
  if (unsaved.length) {
    showTab(store.get(unsaved[0]!))
    if (!(await confirmDelete(message, unsavedLine(unsaved.length)))) return
  }
  const ids = store.removeProfile(id)
  if (!ids) return
  ids.forEach(forgetTab)
  spare.drop(id)
  setVisits(visits.filter((visit) => visit.profileId !== id))
  // Before saveSpaces, so a crash between the two leaves no history of a space that is gone.
  try {
    writeHistoryNow(true)
  } catch (error) {
    historyError(error)
    historySaver.schedule()
  }
  // Saved before the wipe, so a quit during it cannot bring the space back.
  saveSpaces()
  refresh()
  try {
    agentServer?.dropProfile(id)
  } catch (error) {
    // The access is cut, and the id is never used again. Only the save failed, and the wipe must still run.
    console.error('snowy: grants file', error)
  }
  await session.fromPartition(`persist:${id}`).clearStorageData()
}

const partitionFolder = (name: string) => join(app.getPath('userData'), 'Partitions', name)
// No space id has a dot, so this is the folder of no space.
const copyTemp = () => partitionFolder('.copying')
let copying = false

/** Makes a new space with the logins of this one, and none of its tabs. */
async function copySpace(id: string): Promise<void> {
  const find = () => store.snapshot().profiles.find((p) => p.id === id)
  if (copying || !find()) return
  copying = true
  try {
    const source = session.fromPartition(`persist:${id}`)
    const cookies = await memoryCookies(source)
    await copyFiles(source.getStoragePath()!, copyTemp())
    const space = find()
    if (!space || quitting) return
    // In the store only now, because agents read it. No await from here to the rename.
    const copy = store.addProfile(`${space.name.slice(0, 35).trimEnd()} copy`)!
    // Saved first: after a crash, the logins must not lie under an id that is free.
    saveSpaces()
    rmSync(partitionFolder(copy.id), { recursive: true, force: true })
    renameSync(copyTemp(), partitionFolder(copy.id))
    await addCookies(session.fromPartition(`persist:${copy.id}`), cookies)
    openTab(NEW_TAB_URL, copy.id, `${copy.id}-main`, false)
  } catch (error) {
    notify(`Could not copy the space: ${(error as Error).message}`)
  } finally {
    rmSync(copyTemp(), { recursive: true, force: true })
    copying = false
  }
}

/** Reads one file, merges it into the saved bookmarks and tells the panel. A failure shows as a notice. */
function importBookmarks(path: string, from: string): void {
  try {
    const { all, added } = importInto(bookmarksFile(), bookmarks, readBookmarksFile(path))
    bookmarks = all
    win.webContents.send('bookmarks:changed')
    emit()
    notify(added > 0 ? `Imported ${added} bookmark${added === 1 ? '' : 's'} from ${from}` : `No new bookmarks in ${from}`)
  } catch (error) {
    notify(`Could not import from ${from}: ${(error as Error).message}`)
  }
}

/** Saves the list first, so the panel never shows a change that is not on disk. */
function setBookmarks(next: Bookmark[]): boolean {
  try {
    saveBookmarks(bookmarksFile(), next)
  } catch (error) {
    notify(`Could not save the bookmarks: ${(error as Error).message}`)
    return false
  }
  bookmarks = next
  win.webContents.send('bookmarks:changed')
  emit()
  return true
}

/** One press can remove many bookmarks, so a folder asks first. */
async function removeBookmarkFolder(folder: string[]): Promise<void> {
  const count = bookmarks.filter((bookmark) => inFolder(bookmark, folder)).length
  if (count === 0) return
  const detail = `Its ${count} bookmark${count === 1 ? ' is' : 's are'} removed from snowy.`
  if (!(await confirmDelete(`Delete the folder "${folder.at(-1)}"?`, detail))) return
  setBookmarks(bookmarks.filter((bookmark) => !inFolder(bookmark, folder)))
}

function wireBookmarksIpc(): void {
  ipcMain.handle('bookmarks:list', (e) => (fromChrome(e) ? bookmarks : []))
  onChrome('bookmarks:toggle-page', () => pageStar.toggle())
  onChrome('bookmarks:remove', (key) => {
    if (isStr(key)) setBookmarks(removeBookmark(bookmarks, key))
  })
  onChrome('bookmarks:remove-folder', (folder) => {
    if (Array.isArray(folder) && folder.every(isStr)) void removeBookmarkFolder(folder)
  })
  ipcMain.handle('bookmarks:edit', (e, key, title, url) => {
    if (!fromChrome(e) || !isStr(key) || !isStr(title) || !isStr(url)) return false
    const result = editBookmark(bookmarks, key, title, url)
    if ('all' in result) return setBookmarks(result.all)
    notify(result.error)
    return false
  })
  onChrome('bookmarks:import-menu', () => {
    const sources = findBookmarkSources(app.getPath('appData'))
    const items: Electron.MenuItemConstructorOptions[] = sources.length
      ? sources.map((source) => ({ label: source.label, click: () => importBookmarks(source.path, source.label) }))
      : [{ label: 'No browser bookmarks found', enabled: false }]
    items.push(
      { type: 'separator' },
      {
        label: 'From an HTML file...',
        click: () => {
          void dialog
            .showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Bookmarks', extensions: ['html', 'htm'] }] })
            .then((picked) => {
              const path = picked.filePaths[0]
              if (!picked.canceled && path) importBookmarks(path, basename(path))
            })
        }
      }
    )
    Menu.buildFromTemplate(items).popup({ window: win })
  })
}

function wireSpacesIpc(): void {
  onChrome('space-add', (name) => {
    const space = isStr(name) && store.addProfile(name)
    if (!space) return
    saveSpaces()
    openTab(NEW_TAB_URL, space.id, `${space.id}-main`, false)
  })
  onChrome('space-rename', (id, name) => {
    if (!isStr(id) || !isStr(name) || !store.renameProfile(id, name)) return
    saveSpaces()
    emit()
  })
  onChrome('space-delete', (id) => {
    if (isStr(id)) void deleteSpace(id)
  })
  onChrome('space-menu', (id) => {
    if (!isStr(id)) return
    const enabled = store.snapshot().profiles.length > 1
    Menu.buildFromTemplate([
      { label: 'Copy space', click: () => void copySpace(id) },
      { label: 'Delete space...', enabled, click: () => void deleteSpace(id) }
    ]).popup({ window: win })
  })
  onChrome('group-menu', (id) => {
    if (!isStr(id)) return
    Menu.buildFromTemplate([{ label: 'Close Group', click: () => void closeGroup(id) }]).popup({ window: win })
  })
}

/** Opens a tab right below another one, in its group. It does not show it yet. */
function openBelow(tab: Tab, url: string): Tab | null {
  const next = tabsBelow(store.snapshot().tabs, tab)[0]
  const opened = store.open(url, tab.profileId, tab.groupId, false)
  if (opened) store.move(opened.id, next?.id ?? null)
  return opened
}

/** Opens the same page right below the tab, with its back history. */
function duplicateTab(id: string): void {
  const tab = store.get(id)
  if (!tab) return
  const wc = views.get(id)?.webContents
  const past = asleep.get(id) ?? (wc && historyOf(wc))
  const copy = openBelow(tab, tab.url)
  if (!copy) return
  store.update(copy.id, { title: tab.title, favicon: tab.favicon, muted: tab.muted })
  // The new view starts like one that wakes from sleep.
  if (past) asleep.set(copy.id, past)
  showActive()
}

function reloadTab(id: string): void {
  const view = views.get(id)
  if (view) return reload(view.webContents)
  // A sleeping tab wakes behind, and asks the server again.
  if (!ensureView(id, true)) return
  lastActive.set(id, Date.now())
  emit()
}

function setMuted(id: string, muted: boolean): void {
  if (!store.update(id, { muted })) return
  views.get(id)?.webContents.setAudioMuted(muted)
  emit()
}

/**
 * Closes several tabs beside `keep`. It asks first when Reopen cannot bring them all back.
 * After that, it asks once about unsaved work.
 */
async function closeTabs(keep: string, ids: string[]): Promise<void> {
  if (ids.length > CLOSED_LIMIT) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      message: `Close ${ids.length} tabs?`,
      detail: `Reopen can bring back only ${CLOSED_LIMIT} of them.`,
      buttons: ['Close Tabs', 'Cancel'],
      defaultId: 1,
      cancelId: 1
    })
    if (response === 1) return
  }
  const unsaved = await unsavedAmong(ids)
  if (unsaved.length) {
    showTab(store.get(unsaved[0]!))
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      message: `Close ${ids.length === 1 ? '1 tab' : `${ids.length} tabs`}?`,
      detail: unsavedLine(unsaved.length),
      buttons: ['Close Tabs', 'Cancel'],
      defaultId: 1,
      cancelId: 1
    })
    if (response === 1) return
  }
  if (!store.get(keep)) return
  // The kept tab comes to the front first, so no tab wakes only to be closed.
  const takes = store.activeId !== null && ids.includes(store.activeId)
  if (takes) store.activate(keep)
  ids.forEach((id) => closeTab(id))
  if (takes) refresh()
}

/** Right-click on a tab: pin it, the usual tab actions, then sharing it with an agent that has access to its profile. */
function wireTabMenu(): void {
  onChrome('tab-menu', (id) => {
    const tab = isStr(id) ? store.get(id) : undefined
    if (!tab) return
    const server = agentServer
    const shared = new Set(server?.sharedWith(tab.id))
    const share: Electron.MenuItemConstructorOptions[] = (server?.agents() ?? [])
      // The owner has its tab without a share.
      .filter((agent) => agent.client !== tab.owner && agent.profiles.includes(tab.profileId) && !agent.stopped)
      .map(({ client }) => {
        const on = shared.has(client)
        return { label: `${on ? 'Stop sharing' : 'Share'} with ${client}`, click: () => server?.setShared(client, tab.id, !on) }
      })
    const none = `No ${tab.owner === null ? '' : 'other '}agent has access to this profile`
    if (share.length === 0) share.push({ label: none, enabled: false })
    if (isViewSource(tab.url)) share.splice(0, share.length, { label: 'No agent can read a page source', enabled: false })
    const { tabs, closedCount } = store.snapshot()
    const canReopen = (closedCount[tab.profileId] ?? 0) > 0
    const items = tabMenu(tab, tabs, { canReopen, share }, {
      newBelow: () => {
        if (openBelow(tab, NEW_TAB_URL)) showActive()
      },
      reload: () => reloadTab(tab.id),
      duplicate: () => duplicateTab(tab.id),
      setMuted: (muted) => setMuted(tab.id, muted),
      copyAddress: () => clipboard.writeText(tab.url),
      close: () => closeByUser(tab.id),
      closeMany: (ids) => void closeTabs(tab.id, ids),
      reopen: () => reopen(tab.profileId, 1)
    })
    if (tab.owner === null) {
      const pin = !tab.pinned
      items.unshift(
        { label: pin ? 'Pin Tab' : 'Unpin Tab', click: () => void (store.pin(tab.id, pin) && emit()) },
        { type: 'separator' }
      )
    }
    Menu.buildFromTemplate(items).popup({ window: win })
  })
}

/** A picture hides the blur of the desktop, so macOS draws that blur only for the glass look. */
const vibrancy = () => (look.get().wallpaper === 'glass' ? 'sidebar' : null)

/** Runs a change of the look, and shows it. A failure keeps the look and tells the user. */
async function changeLook(change: () => void | Promise<void>): Promise<void> {
  try {
    await change()
  } catch (error) {
    return notify(`Could not change the look: ${(error as Error).message}`)
  }
  if (win.isDestroyed()) return
  win.setVibrancy(vibrancy())
  emit()
}

async function pickWallpaper(): Promise<void> {
  const picked = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: 'Pictures', extensions: ['jpg', 'jpeg', 'png', 'heic', 'webp', 'avif', 'tif', 'tiff'] }]
  })
  const path = picked.canceled ? undefined : picked.filePaths[0]
  if (path) await changeLook(() => look.usePicture(path))
}

function wireLookIpc(): void {
  onChrome('look', (wallpaper, colors) => void changeLook(() => look.set({ wallpaper, colors })))
  onChrome('look-picture', () => void pickWallpaper())
  ipcMain.handle('look-picture-bytes', (e) => (fromChrome(e) ? look.pictureBytes() : null))
}

function wireIpc(): void {
  wireLookIpc()
  wireFilesIpc()
  wireFileDrag({ fromChrome: (sender) => sender === win.webContents, roots: () => fileRoots })
  wireFileMenu({
    win: () => win,
    fromChrome: (sender) => sender === win.webContents,
    roots: () => fileRoots,
    agents: () => agentServer?.agents() ?? [],
    attached: (client) => agentServer?.attached(client).length ?? 0,
    attach: (client, file) => agentServer?.attach(client, file) ?? { ok: false, error: 'snowy is not ready.' },
    confirm: (data) => askUser(data, new AbortController().signal),
    openUrl: openUrlTab,
    page: frontPage,
    notify
  })
  wireTabMenu()
  wireSpacesIpc()
  wireBookmarksIpc()
  wirePaletteIpc()
  wireHistoryView({
    win: () => win,
    fromChrome,
    onChrome,
    visits: () => visits,
    remove: removeVisits,
    confirm: confirmDelete,
    spaceName: (id) => store.snapshot().profiles.find((profile) => profile.id === id)?.name
  })
  ipcMain.handle('state', (e) => (fromChrome(e) ? appState() : null))
  onChrome('recording:toggle', toggleRecording)
  onChrome('toast:dismiss', (id) => {
    if (typeof id === 'number') downloads.dismiss(id)
  })
  ipcMain.handle('downloads', (e) => (fromChrome(e) ? downloads.list.entries() : []))
  onChrome('download', (id, action) => {
    if (typeof id === 'number' && DOWNLOAD_ACTIONS.includes(action as DownloadAction)) downloads.list.run(id, action as DownloadAction)
  })
  onChrome('downloads:clear', () => downloads.list.clear())
  onChrome('sidebar', (shown) => {
    if (typeof shown === 'boolean') setSidebar(shown)
  })
  // Hiding the sidebar takes its focused field away, so the keyboard goes to the page.
  onChrome('focus-page', () => frontPage()?.focus())
  onChrome('resume-agents', () => setAgentsStopped(false))
  // The button goes away with the zoom, so the keyboard goes to the page.
  onChrome('zoom-reset', () => {
    zoomPage(null)
    frontPage()?.focus()
  })
  onChrome('home', (open) => {
    if (typeof open !== 'boolean') return
    homeOpen = open
    if (open) devicesOpen = false
    refresh()
  })
  onChrome('devices-open', (open) => {
    if (typeof open !== 'boolean') return
    devicesOpen = open
    if (open) homeOpen = false
    refresh()
  })
  onChrome('answer-question', (id, reply) => {
    if (!isStr(id) || typeof reply !== 'object' || reply === null) return
    const { kind, text } = reply as { kind?: unknown; text?: unknown }
    if ((kind === 'choice' || kind === 'typed') && isStr(text)) agentServer?.answer(id, { kind, text })
  })
  onChrome('takeover', toggleTakeover)
  onChrome('site-menu', openSiteMenu)
  onChrome('help-open', (id) => {
    if (!isStr(id)) return
    const tabId = agentServer?.questions().find((q) => q.id === id)?.tabId
    if (!tabId || !store.activate(tabId)) return
    // Before the page shows, so a tab that wakes does not log its load for the agent.
    agentServer?.setTaken(tabId, true)
    showActive()
  })
  // The page names a question and a block. Main builds the content from the question's own text.
  ipcMain.handle('question-copy', async (e, id, block) => {
    const question = fromChrome(e) && isStr(id) ? agentServer?.questions().find((q) => q.id === id) : undefined
    if (!question) return false
    if (block === undefined) {
      clipboard.writeText(question.text)
      return true
    }
    const found = typeof block === 'number' ? parseBlocks(question.text)[block] : undefined
    if (!found || found.kind === 'text') return false
    await clipboard.write([new ClipboardItem(blockClip(found))])
    return true
  })
  // The page names an agent and a step. Main builds the text, so the page cannot put its own text on the clipboard.
  ipcMain.handle('agent-command-copy', (e, kind, step) => {
    if (!fromChrome(e) || !isStr(kind) || (step !== 'connect' && step !== 'mcp')) return false
    const command = agentCommand(kind, step)
    if (!command) return false
    clipboard.writeText(command)
    return true
  })
  onChrome('update-open', () => {
    if (update) void shell.openExternal(update.url)
  })
  ipcMain.handle('command-state', (e) => (fromChrome(e) ? commandState() : null))
  ipcMain.handle('command-install', (e) => (fromChrome(e) ? installCommand() : null))
  ipcMain.handle('command-path-copy', (e) => {
    if (!fromChrome(e)) return false
    clipboard.writeText(userPathCommand())
    return true
  })
  onChrome('inspect-toggle', toggleInspect)
  onChrome('inspect-send', (note) => {
    if (isStr(note)) sendInspected(note)
  })
  onChrome('find', (text) => {
    if (isStr(text)) finder.search(text)
  })
  onChrome('find-step', (forward) => {
    if (typeof forward === 'boolean') finder.step(forward)
  })
  onChrome('find-close', () => {
    finder.end()
    frontPage()?.focus()
  })
  onChrome('mention-open', (id, behind) => {
    const mention = openableMentions().find((m) => m.id === id)
    if (mention) openMention(mention, behind === true)
  })
  ipcMain.handle('activity', (e) => (fromChrome(e) ? (agentServer?.activity(50) ?? []) : []))
  onChrome('activity-save', saveActivity)
  onChrome('agent-stop', (client, stop) => {
    if (isStr(client) && typeof stop === 'boolean') agentServer?.setClientStopped(client, stop)
  })
  onChrome('agent-continue', (client) => {
    if (isStr(client)) agentServer?.releaseWait(client)
  })
  onChrome('agent-revoke', (client) => {
    if (!isStr(client) || !CLIENT_NAME.test(client)) return
    agentServer?.revokeClient(client)
    rmSync(clientKeyPath(client), { force: true })
  })
  onChrome('agent-add-space', (client, profileId) => {
    if (isStr(client) && isStr(profileId)) agentServer?.addProfile(client, profileId)
  })
  onChrome('open', (input, profileId, groupId, reuse, behind) => {
    if (!isStr(input) || !isStr(profileId) || !isStr(groupId)) return
    const url = typedUrl(input)
    if (!url) return
    if (behind === true) openBehind(url, profileId, groupId)
    else openTab(url, profileId, groupId, reuse === true)
  })
  onChrome('activate', (id) => {
    if (isStr(id) && store.activate(id)) showActive()
  })
  onChrome('tab-move', (id, beforeId) => {
    if (isStr(id) && (beforeId === null || isStr(beforeId)) && store.move(id, beforeId)) emit()
  })
  onChrome('tab-mute', (id, muted) => {
    if (isStr(id) && typeof muted === 'boolean') setMuted(id, muted)
  })
  onChrome('close', (id) => {
    if (isStr(id)) closeByUser(id)
  })
  onChrome('reopen', (profileId, count) => {
    if (!isStr(profileId) || typeof count !== 'number') return
    reopen(profileId, Math.min(Math.max(1, Math.floor(count)), CLOSED_LIMIT))
  })
  onChrome('navigate', (id, input) => {
    if (!isStr(id) || !isStr(input)) return
    const url = typedUrl(input)
    // Activating comes first, so an address typed over Home or Devices opens on screen.
    if (!url || !store.activate(id)) return
    const wc = ensureView(id)?.webContents
    const before = store.get(id)?.url
    // A page that shows something keeps its address until did-navigate, so a download or a
    // cancelled load changes nothing. A page with nothing keeps what the user asked for.
    if (wc && before && !loaded.has(wc)) {
      replaced.set(id, replaced.get(id) ?? before)
      store.update(id, localPort(before) === localPort(url) ? { url } : { url, source: null })
    }
    // The user asked for this address, also when it is the one a woken tab loads.
    reloading.delete(id)
    markSent(wc)
    void wc?.loadURL(url).catch(() => undefined)
    showActive()
  })
  const page = (id: unknown) => (isStr(id) ? views.get(id)?.webContents : undefined)
  const onPageButton = (channel: string, act: (id: string) => void) =>
    onChrome(channel, (id) => {
      if (!isStr(id)) return
      act(id)
      focusFront(id)
    })
  onPageButton('back', (id) => stepByUser(id, -1))
  onPageButton('forward', (id) => stepByUser(id, 1))
  onPageButton('reload', (id) => reload(page(id)))
  onChrome('history-menu', (id, back) => {
    if (isStr(id) && typeof back === 'boolean') historyMenu(id, back)
  })
  onChrome('stop', (id) => page(id)?.stop())
  onChrome('page-wait', (id) => {
    const wc = page(id)
    if (!wc) return
    frozen.wait(wc)
    // The button took the keyboard from the page.
    wc.focus()
  })
}

/** An agent thinks or runs other tools between two calls, so a recent call counts as work. */
const workingAgents = (): string[] =>
  ableAgents().filter((a) => a.step || Date.now() - a.lastAt < WORKING_MS).map((a) => a.client)

let askingToQuit = false

/** Cmd+Q and the red window button. Only they ask, so a logout or a kill signal never waits for an answer. */
async function quitFromMenu(): Promise<void> {
  if (askingToQuit) return
  askingToQuit = true
  const names = workingAgents()
  const files = downloads.list.unfinished()
  const who = names.length === 1 ? names[0] : `${names.length} agents`
  let quit =
    names.length + files === 0 ||
    (await confirmQuit(
      names.length
        ? `${who} may still be working. Quit anyway?`
        : `${files === 1 ? 'A download is' : `${files} downloads are`} not finished. Quit anyway?`,
      [
        names.length && 'Quitting closes the tabs that agents opened and stops their work in snowy.',
        files && 'Downloads that are not finished are lost.'
      ].filter(Boolean).join(' '),
      'Keep Working'
    ))
  // With no page there is nothing to wait for.
  const unsaved = quit && views.size ? await unsavedAmong([...views.keys()]) : []
  if (unsaved.length) {
    showTab(store.get(unsaved[0]!))
    quit = await confirmQuit('Quit with unsaved changes?', unsavedLine(unsaved.length), 'Cancel')
  }
  askingToQuit = false
  if (quit) app.quit()
}

async function confirmQuit(message: string, detail: string, stay: string): Promise<boolean> {
  if (win.isMinimized()) win.restore()
  // Not the sync call, which would stop the agents while the question is open.
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    message,
    detail,
    buttons: [stay, 'Quit'],
    defaultId: 0,
    cancelId: 0
  })
  return response === 1
}

function buildMenu(): void {
  menuRecording = recorder.state() !== null
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        // The entries of Electron's appMenu role, with a Quit that asks first.
        submenu: [
          { role: 'about' },
          // In development this would make Electron itself the default browser.
          { label: 'Set as Default Browser...', enabled: app.isPackaged, click: setDefaultBrowser },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { label: `Quit ${app.name}`, accelerator: 'Cmd+Q', click: () => void quitFromMenu() }
        ]
      },
      {
        label: 'File',
        submenu: [
          { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: newTab },
          { label: 'Open File...', accelerator: 'CmdOrCtrl+O', click: () => void fileActions.openFiles() },
          { label: 'Command Bar', accelerator: 'CmdOrCtrl+K', click: togglePalette },
          { label: 'Open Address', accelerator: 'CmdOrCtrl+L', click: focusAddress },
          {
            label: 'Close Tab',
            accelerator: 'CmdOrCtrl+W',
            // Home and Devices hide the tab, and nobody closes a tab they cannot see.
            click: () => store.activeId && !covered() && closeByUser(store.activeId)
          },
          {
            label: 'Reopen Closed Tab',
            accelerator: 'CmdOrCtrl+Shift+T',
            click: () => reopen(store.activeProfileId(), 1)
          },
          { type: 'separator' },
          { label: 'Send Tab to Agent', accelerator: 'CmdOrCtrl+Shift+S', click: () => void sendActiveTab() },
          { label: 'Point at Element', accelerator: 'CmdOrCtrl+Shift+I', click: () => void toggleInspect() },
          { label: menuRecording ? 'Stop Recording' : 'Record Tab', accelerator: 'CmdOrCtrl+Alt+R', click: toggleRecording },
          { type: 'separator' },
          { label: 'Save Page As...', accelerator: 'CmdOrCtrl+S', click: () => void fileActions.savePageAs() },
          // The print window of macOS also saves a PDF, and it opens with no printer too.
          { label: 'Print...', accelerator: 'CmdOrCtrl+P', click: () => frontPage()?.print() },
          { type: 'separator' },
          { label: 'Install snowy Command', click: () => void runInstallCommand(win) }
        ]
      },
      { role: 'editMenu' },
      {
        label: 'View',
        // The entries of Electron's viewMenu role, after the sidebar item.
        submenu: [
          {
            label: sidebarShown ? 'Hide Sidebar' : 'Show Sidebar',
            accelerator: 'Ctrl+Cmd+S',
            click: () => setSidebar(!sidebarShown)
          },
          { label: 'Downloads', accelerator: 'Alt+CmdOrCtrl+L', click: showDownloads },
          { type: 'separator' },
          // Not the roles for these: a role acts on snowy's own window when the keyboard is in the toolbar.
          { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => reload(frontPage()) },
          { label: 'Force Reload', accelerator: 'Shift+CmdOrCtrl+R', click: () => reload(frontPage(), true) },
          { label: 'Stop', accelerator: 'CmdOrCtrl+.', click: () => frontPage()?.stop() },
          { label: 'View Source', accelerator: 'Alt+CmdOrCtrl+U', click: () => fileActions.viewSource() },
          { label: 'Toggle Developer Tools', accelerator: 'Alt+CmdOrCtrl+I', click: onFrontPage(toggleTools) },
          { label: 'Inspect Element', accelerator: 'Alt+CmdOrCtrl+C', click: onFrontPage(pickElement) },
          { label: 'JavaScript Console', accelerator: 'Alt+CmdOrCtrl+J', click: onFrontPage(showConsole) },
          ...(app.isPackaged ? [] : [{ label: 'snowy Developer Tools', click: () => openOwnTools(win.webContents) }]),
          { type: 'separator' },
          { label: 'Find in Page', accelerator: 'CmdOrCtrl+F', click: startFind },
          { label: 'Find Next', accelerator: 'CmdOrCtrl+G', click: () => stepFind(true) },
          { label: 'Find Previous', accelerator: 'CmdOrCtrl+Shift+G', click: () => stepFind(false) },
          { type: 'separator' },
          { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => zoomPage(null) },
          { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', click: () => zoomPage(1) },
          { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => zoomPage(-1) },
          { type: 'separator' },
          { role: 'togglefullscreen' }
        ]
      },
      {
        label: 'Go',
        submenu: [
          { label: 'Back', accelerator: 'CmdOrCtrl+[', click: () => store.activeId && !covered() && stepByUser(store.activeId, -1) },
          { label: 'Forward', accelerator: 'CmdOrCtrl+]', click: () => store.activeId && !covered() && stepByUser(store.activeId, 1) },
          { type: 'separator' },
          { label: 'Bookmark This Page', accelerator: 'CmdOrCtrl+D', click: () => pageStar.toggle() },
          { type: 'separator' },
          { label: 'Next Tab', accelerator: 'Ctrl+Tab', click: () => stepTab(1) },
          { label: 'Previous Tab', accelerator: 'Ctrl+Shift+Tab', click: () => stepTab(-1) },
          // macOS runs the shortcut of a hidden item too.
          ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
            label: `Tab ${n}`,
            accelerator: `CmdOrCtrl+${n}`,
            visible: false,
            click: () => goToTab(n)
          })),
          { type: 'separator' },
          { label: 'Show History', accelerator: 'CmdOrCtrl+Y', click: showHistory },
          { label: 'Clear History...', click: () => void clearHistory() }
        ]
      },
      {
        label: 'Agents',
        submenu: [
          {
            label: 'Stop All Agents',
            accelerator: 'CmdOrCtrl+Shift+.',
            enabled: !agentsStopped,
            click: () => setAgentsStopped(true)
          },
          { label: 'Resume Agents', enabled: agentsStopped, click: () => setAgentsStopped(false) },
          { type: 'separator' },
          { label: 'Take Over or Hand Back Tab', accelerator: 'CmdOrCtrl+Shift+H', click: toggleTakeover }
        ]
      },
      { role: 'windowMenu' }
    ])
  )
}

function setSidebar(shown: boolean): void {
  sidebarShown = shown
  try {
    writeFileAtomic(sidebarFile(), String(shown))
  } catch (error) {
    console.error('snowy: sidebar file', error)
  }
  buildMenu()
  layout()
  emit()
}

/** The kill switch. Stopping cuts every agent at once. Only the user resumes, from inside snowy. */
function setAgentsStopped(stopped: boolean): void {
  agentsStopped = stopped
  buildMenu()
  syncThrottling()
  emit()
  // Last, because it throws when the stop cannot be saved, after it has cut the agents.
  agentServer?.setPaused(stopped)
}

const UPDATE_EVERY_MS = 6 * 60 * 60 * 1000

/**
 * Asks GitHub for the latest release and keeps it when it is newer than this app. snowy never
 * downloads or installs it: the sidebar button opens the release page. A packaged app checks.
 * SNOWY_CHECK_UPDATES=1 turns the check on in a dev run, and SNOWY_UPDATE_CURRENT fakes the app version for a test.
 */
async function checkForUpdate(): Promise<void> {
  try {
    const response = await fetch(RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'snowy' },
      signal: AbortSignal.timeout(10_000)
    })
    if (!response.ok) return
    const found = parseLatestRelease(await response.json(), process.env['SNOWY_UPDATE_CURRENT'] ?? app.getVersion())
    if (JSON.stringify(found) === JSON.stringify(update)) return
    update = found
    emit()
  } catch {
    // Offline or rate limited. The next check tries again.
  }
}

function startUpdateChecks(): void {
  if (process.env['SNOWY_NO_UPDATE_CHECK'] === '1') return
  if (!app.isPackaged && process.env['SNOWY_CHECK_UPDATES'] !== '1') return
  setTimeout(() => void checkForUpdate(), 8_000)
  setInterval(() => void checkForUpdate(), UPDATE_EVERY_MS)
}

/** A shell agent has no connection between calls, so a recent call counts too. */
const agentInUse = (): boolean => ableAgents().some((a) => a.connected || Date.now() - a.lastAt < SLEEP_AFTER_MS)

let leavingFullScreen = false

/** Hides the window in place of a close, so agents go on. */
function hideWindow(): void {
  if (leavingFullScreen) return
  // Hiding a full-screen window leaves a black Space behind.
  if (win.isFullScreen()) {
    leavingFullScreen = true
    win.once('leave-full-screen', () => {
      leavingFullScreen = false
      if (!quitting) hideWindow()
    })
    win.setFullScreen(false)
    return
  }
  void recorder.stop()
  // The simulator capture would run for nobody.
  if (devicesOpen) {
    devicesOpen = false
    homeOpen = true
    devices.stop()
    refresh()
  }
  win.hide()
  // The app in front before comes back, and no menu shortcut acts on a window nobody sees.
  app.hide()
  // Set only now: a --background start must not take focus.
  app.once('did-become-active', () => win.show())
}

function createWindow(): void {
  win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 500,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 20, y: 21 },
    vibrancy: vibrancy() ?? undefined,
    visualEffectState: 'active',
    backgroundColor: '#00000000',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true
    }
  })
  win.contentView.on('bounds-changed', layout)
  // The green button or Ctrl+Cmd+F. Electron does not tell the page views.
  win.on('leave-full-screen', leavePageFullScreen)
  win.on('enter-full-screen', () => fullScreenNotice.show())
  win.on('focus', () => fullScreenNotice.show())
  win.on('close', (event) => {
    // A quit, a logout and a kill signal go through before-quit first, so they never wait here.
    if (quitting) return
    event.preventDefault()
    if (agentInUse()) return hideWindow()
    // The window is all of snowy, so closing it asks what Cmd+Q asks.
    void quitFromMenu()
  })
  // An open card or the hidden recording window would keep snowy running after its window is gone.
  // before-quit saves a recording first.
  win.on('closed', () => app.quit())
  // A reload drops the panel without telling main, so the capture must not keep running.
  win.webContents.on('did-start-loading', () => devices.stop())
  overlay = new Overlay(win)
  win.on('move', placeOverlay)
  win.on('hide', placeOverlay)
  win.on('move', () => suggestions.place())
  win.on('hide', () => suggestions.dismiss())
  win.on('blur', () => suggestions.dismiss())
  win.on('minimize', () => suggestions.dismiss())
  win.on('show', placeOverlay)
  setWatched((wcId) => watchedAgentTab()?.webContents.id === wcId)
  onAgentEvent((wcId, event) => {
    if (event.kind === 'busy') {
      if (event.on) busyPages.add(wcId)
      else busyPages.delete(wcId)
    }
    if (watchedAgentTab()?.webContents.id === wcId) overlay.send(event)
  })
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
  // --background opens the window without taking focus from the app in front, for scripted runs.
  win.once('ready-to-show', () => (BACKGROUND_START ? win.showInactive() : win.show()))
  win.webContents.once('did-finish-load', () => {
    if (store.snapshot().tabs.length === 0) {
      const profileId = store.activeProfileId()
      store.open(NEW_TAB_URL, profileId, `${profileId}-main`, false)
    }
    store.snapshot().tabs.forEach((tab) => refreshSource(tab.id))
    // Start on Home. The restored tabs stay asleep until the user opens one.
    homeOpen = true
    layout()
    emit()
    if (!BACKGROUND_START) spare.schedule()
    if (badFiles.length) {
      notify(`Could not read ${badFiles.splice(0).join(' and ')}. The old file is kept with .bad at the end.`)
    }
    const links = waitingLinks ?? []
    waitingLinks = null
    links.forEach(openLink)
  })
}

const grantsFile = () => join(app.getPath('userData'), 'grants.json')

function loadGrants(): Grant[] {
  const saved = readJson(grantsFile())
  return Array.isArray(saved) ? (saved as Grant[]) : []
}

const host: Host = {
  profiles: () => store.snapshot().profiles,
  tabs: (ids) => {
    const wanted = new Set(ids)
    return store
      .snapshot()
      .tabs.filter((tab) => wanted.has(tab.id) && !isViewSource(tab.url))
      .map((tab) => ({
        id: tab.id,
        profile: tab.profileId,
        title: tab.title,
        url: tab.url,
        owner: tab.owner,
        sleeping: tab.sleeping
      }))
  },
  newTab(profileId, url, owner) {
    const group = store.ensureGroup(profileId, `Agent: ${owner}`)
    const tab = group && store.open(url, profileId, group.id, false, { activate: false, owner })
    if (!tab) return null
    ensureView(tab.id)
    emit()
    return tab.id
  },
  closeTab(id) {
    if (!store.get(id) || store.get(id)?.owner === null) return false
    closeTab(id, true, false)
    return true
  },
  devices,
  wc(id) {
    const tab = store.get(id)
    // A source shows the text of hidden and secret fields, so no agent reads one, also in a shared tab.
    if (!tab || isViewSource(tab.url)) return undefined
    const wasAsleep = tab.sleeping
    const view = ensureView(id, true)
    lastActive.set(id, Date.now())
    if (wasAsleep) emit()
    return view?.webContents
  },
  lastDownload: (client) => downloads.last(client),
  keepDrawing,
  saveShot: (client, name, image) => downloads.save(client, name, Buffer.from(image, 'base64')),
  readLog(id, client, kind, errorsOnly, cleared) {
    // Not wc(), which wakes a sleeping tab.
    const wc = views.get(id)?.webContents
    return wc ? pageLogs.read(wc, client, kind, errorsOnly, cleared) : { entries: [], more: 0 }
  }
}

async function confirmConnect(
  client: string,
  names: string[],
  hours: number,
  from: ConnectOrigin,
  gone: AbortSignal
): Promise<boolean> {
  // A request must be seen, but it must not pull the window in front of what the user is doing.
  app.dock?.bounce('critical')
  return askUser(
    {
      kind: 'connect',
      client,
      profiles: names,
      hours,
      from: plain(from.parent),
      folder: basename(plain(from.cwd))
    },
    gone
  )
}

/** The element name in `what` comes from the page, so control characters are removed. */
function confirmWrite(request: WriteRequest, gone: AbortSignal): Promise<boolean> {
  app.dock?.bounce('critical')
  return askUser(
    {
      kind: 'write',
      ...request,
      what: plain(request.what),
      sites: request.sites.map(plain),
      from: request.from?.map(plain) ?? null
    },
    gone
  )
}

/** The field and label come from the page and the agent, so control characters are removed. */
function askSecret(request: SecretRequest, gone: AbortSignal): Promise<string | null> {
  app.dock?.bounce('critical')
  return askSecretCard(
    {
      kind: 'secret',
      client: request.client,
      site: plain(request.site),
      field: plain(request.field),
      label: plain(request.label)
    },
    gone
  )
}

async function startAgent(): Promise<void> {
  const grants = new GrantStore(loadGrants())
  const saveGrants = () => writeFileAtomic(grantsFile(), JSON.stringify(grants.list()))
  const stopsFile = join(app.getPath('userData'), 'stops.json')
  const stops = loadStops(stopsFile)
  // Before the server starts, so the window shows the stop even when the server cannot start.
  agentsStopped ||= stops.paused
  agentServer = await startAgentServer(
    {
      host,
      firstRef: randomInt(1_000_000),
      grants,
      saveGrants,
      stops,
      saveStops: (next) => writeFileAtomic(stopsFile, JSON.stringify(next)),
      confirmConnect,
      confirmWrite,
      askSecret,
      recipes: () => loadRecipes(join(app.getPath('userData'), 'recipes')),
      onChange: onAgentsChanged
    },
    socketPath()
  )
  // The menu and the sidebar take the loaded state, and a stop or resume pressed meanwhile reaches the server.
  setAgentsStopped(agentsStopped)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.whenReady().then(async () => {
    // A crash during a space copy leaves this, with logins in it.
    rmSync(copyTemp(), { recursive: true, force: true })
    await loadRoots()
    wireIpc()
    buildMenu()
    createWindow()
    startUpdateChecks()
    setInterval(sleepIdleTabs, 30_000)
    // Last, because it can fail (a bad socket path, for example) and the lines above must still run.
    await startAgent()
  })
}
app.on('before-quit', (event) => {
  // A recording in progress is saved first, then the app quits again.
  if (recorder.busy) {
    event.preventDefault()
    void recorder.stop().finally(() => app.quit())
    return
  }
  quitting = true
  spare.stop()
  tabSaver.flush()
  historySaver.flush()
  agentServer?.stop()
})
app.on('before-quit', () => devices.stop())
