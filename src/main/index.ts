import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell, WebContentsView, type WebContents } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { socketPath } from '../shared/socket'
import type { AppState, Profile } from '../shared/types'
import { NEW_TAB_URL, toUrl } from '../shared/url'
import { GrantStore, type Grant } from './agent/grants'
import { loadRecipes } from './agent/recipes'
import { onAgentEvent, setWatched } from './agent/pointer'
import { startAgentServer, type AgentServer, type ConnectOrigin, type WriteRequest } from './agent/server'
import type { Host } from './agent/tools'
import { isInside, listDir, searchFiles } from './files'
import type { Mention } from '../shared/mentions'
import { availableCommands, COMMANDS, type CommandName, type PaletteAction } from '../shared/palette'
import { Overlay } from './overlay'
import { Palette } from './palette'
import { askUser } from './prompt'
import { DEFAULT_SPACES, mainGroups, parseSpaces } from './spaces'
import { CLOSED_LIMIT, TabStore } from './store'

const SIDEBAR_W = 240
const TOOLBAR_H = 48
const SLEEP_AFTER_MS = 10 * 60_000
const BACKGROUND_START = process.argv.includes('--background')

const spacesFile = () => join(app.getPath('userData'), 'spaces.json')

function loadSpaces(): Profile[] {
  try {
    return parseSpaces(readFileSync(spacesFile(), 'utf8'))
  } catch {
    return DEFAULT_SPACES
  }
}

const initialSpaces = loadSpaces()
const store = new TabStore(initialSpaces, mainGroups(initialSpaces))

function saveSpaces(): void {
  writeFileSync(spacesFile(), JSON.stringify(store.snapshot().profiles), { mode: 0o600 })
}

let win: BrowserWindow
let overlay: Overlay
const palette = new Palette()
const views = new Map<string, WebContentsView>()
const lastActive = new Map<string, number>()
let shownId: string | null = null

let agentsStopped = false
let homeOpen = false
let agentServer: AgentServer | undefined

const appState = (): AppState => ({
  ...store.snapshot(),
  agentsStopped,
  home: homeOpen,
  agents: agentServer?.agents() ?? [],
  questions: agentServer?.questions() ?? [],
  mentions: openableMentions(),
  recipeRuns: agentServer?.recipeRuns() ?? []
})

/** Newest first. A mention of a deleted space has nowhere to open, so it is left out. */
function openableMentions(): Mention[] {
  const spaces = new Set(store.snapshot().profiles.map((profile) => profile.id))
  return (agentServer?.mentions() ?? []).filter((mention) => spaces.has(mention.profile))
}

function emit(): void {
  if (!win.isDestroyed()) win.webContents.send('state', appState())
}

/**
 * The active tab fills the page area, unless Home is open. An agent tab stays visible but sits
 * left of the window, because Chromium drops mouse input for a hidden view. Other tabs are hidden.
 */
function layout(): void {
  const { width, height } = win.getContentBounds()
  const shown = { x: SIDEBAR_W, y: TOOLBAR_H, width: width - SIDEBAR_W, height: height - TOOLBAR_H }
  const parked = { ...shown, x: -shown.width - 200 }
  for (const [id, view] of views) {
    const front = id === store.activeId && !homeOpen
    const agent = store.get(id)?.owner != null
    view.setVisible(front || agent)
    view.setBounds(front ? shown : parked)
  }
  placeOverlay()
}

const watchedAgentTab = (): WebContentsView | undefined => {
  const active = store.activeId ? store.get(store.activeId) : undefined
  return !homeOpen && active && active.owner !== null ? views.get(active.id) : undefined
}

let seenQuestions = 0

/** A new question bounces the Dock icon and the badge counts open ones. Neither takes focus. */
function onAgentsChanged(): void {
  const count = agentServer?.questions().length ?? 0
  app.dock?.setBadge(count > 0 ? String(count) : '')
  if (count > seenQuestions) app.dock?.bounce('informational')
  seenQuestions = count
  emit()
}

/** The pointer overlay covers the page area while the user looks at an agent's tab. */
function placeOverlay(): void {
  if (!overlay) return
  if (!watchedAgentTab() || win.isMinimized()) return overlay.place(null)
  const c = win.getContentBounds()
  overlay.place({ x: c.x + SIDEBAR_W, y: c.y + TOOLBAR_H, width: c.width - SIDEBAR_W, height: c.height - TOOLBAR_H })
}

function ensureView(id: string): WebContentsView | undefined {
  const existing = views.get(id)
  if (existing) return existing
  const tab = store.get(id)
  if (!tab) return undefined
  // Page views get no preload and a sandbox, so a page cannot reach the app's IPC.
  // An agent tab keeps running in the background, so its throttling is off.
  const view = new WebContentsView({
    webPreferences: {
      partition: `persist:${tab.profileId}`,
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: tab.owner === null
    }
  })
  const wc = view.webContents
  wc.on('page-title-updated', (_e, title) => {
    if (store.update(id, { title })) emit()
  })
  wc.on('did-navigate', (_e, url) => {
    if (store.update(id, { url })) emit()
  })
  wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
    if (isMainFrame && store.update(id, { url })) emit()
  })
  wc.on('page-favicon-updated', (_e, icons) => {
    if (store.update(id, { favicon: icons[0] ?? null })) emit()
  })
  wc.setWindowOpenHandler(({ url }) => {
    const current = store.get(id)
    const target = toUrl(url)
    // A popup from an agent tab is dropped, so an agent never opens a tab in front of the user.
    if (current && current.owner === null && target) openTab(target, current.profileId, current.groupId, true)
    return { action: 'deny' }
  })
  win.contentView.addChildView(view)
  views.set(id, view)
  layout()
  void wc.loadURL(tab.url).catch(() => undefined)
  return view
}

function destroyView(id: string): void {
  const view = views.get(id)
  if (!view) return
  win.contentView.removeChildView(view)
  view.webContents.close()
  views.delete(id)
}

function showActive(): void {
  homeOpen = false
  const id = store.activeId
  if (shownId && shownId !== id) lastActive.set(shownId, Date.now())
  shownId = id
  if (id) {
    const view = ensureView(id)
    layout()
    view?.webContents.focus()
    store.update(id, { sleeping: false })
    lastActive.set(id, Date.now())
  } else {
    layout()
  }
  emit()
}

function openTab(url: string, profileId: string, groupId: string, reuse: boolean): void {
  if (store.open(url, profileId, groupId, reuse)) showActive()
}

function closeTab(id: string): void {
  const wasActive = id === store.activeId
  if (!store.close(id)) return
  destroyView(id)
  lastActive.delete(id)
  if (wasActive) showActive()
  else emit()
}

function reopen(profileId: string, count: number): void {
  if (store.reopen(profileId, count).length) showActive()
}

function newTab(): void {
  const profileId = store.activeProfileId()
  const active = store.activeId ? store.get(store.activeId) : undefined
  openTab(NEW_TAB_URL, profileId, active?.groupId ?? `${profileId}-main`, false)
}

function sleepIdleTabs(): void {
  let changed = false
  for (const [id, view] of views) {
    if (id === store.activeId || view.webContents.isCurrentlyAudible()) continue
    if (store.get(id)?.owner !== null) continue
    if (Date.now() - (lastActive.get(id) ?? 0) < SLEEP_AFTER_MS) continue
    destroyView(id)
    store.update(id, { sleeping: true })
    changed = true
  }
  if (changed) emit()
}

const isStr = (value: unknown): value is string => typeof value === 'string'
const fromChrome = (e: { sender: WebContents }) => e.sender === win.webContents

const rootsFile = () => join(app.getPath('userData'), 'files-roots.json')
let fileRoots: string[] = []

/** The folders the Files panel may show. A folder is stored as its real path, so a symlink cannot escape it. */
async function loadRoots(): Promise<void> {
  let saved: unknown = null
  try {
    saved = JSON.parse(readFileSync(rootsFile(), 'utf8'))
  } catch {
    // first run: start with Downloads
  }
  const wanted = Array.isArray(saved) ? saved.filter(isStr) : [app.getPath('downloads')]
  const real = await Promise.all(wanted.map((path) => realpath(path).catch(() => null)))
  fileRoots = real.filter((path): path is string => path !== null)
}

const saveRoots = () => writeFileSync(rootsFile(), JSON.stringify(fileRoots))

function openFileTab(path: string): void {
  const profileId = store.activeProfileId()
  const active = store.activeId ? store.get(store.activeId) : undefined
  openTab(pathToFileURL(path).href, profileId, active?.groupId ?? `${profileId}-main`, true)
}

/** Opens what an agent mentioned, and its links, as tabs in its space. The first one comes to the front. */
function openMention(mention: Mention): void {
  const group = `${mention.profile}-main`
  const urls = [mention.url, ...mention.links.map((link) => link.url)]
  const tabs = urls.flatMap((url, index) => {
    const tab = store.open(url, mention.profile, group, true, { activate: index === 0 })
    return tab ? [tab] : []
  })
  // Load every tab now, so the sidebar shows titles. The sleep timer counts from here.
  for (const tab of tabs) {
    ensureView(tab.id)
    lastActive.set(tab.id, Date.now())
  }
  showActive()
}

function togglePalette(): void {
  const snapshot = store.snapshot()
  const names = Object.fromEntries(snapshot.profiles.map((profile) => [profile.id, profile.name]))
  const recent = (id: string) => (id === store.activeId ? Infinity : (lastActive.get(id) ?? 0))
  const tabs = snapshot.tabs
    .toSorted((a, b) => recent(b.id) - recent(a.id))
    .slice(0, 60)
    .map((tab) => ({ id: tab.id, title: tab.title, url: tab.url, profile: names[tab.profileId] ?? tab.profileId }))
  const available = availableCommands({
    canReopen: (snapshot.closedCount[store.activeProfileId()] ?? 0) > 0,
    canOpenLast: openableMentions().length > 0,
    agentsStopped
  })
  palette.toggle(win, { tabs, available })
}

function runPaletteAction(action: PaletteAction): void {
  if (action.type === 'activate') {
    if (store.activate(action.tabId)) showActive()
    return
  }
  if (action.type === 'open') {
    const url = toUrl(action.input)
    const profileId = store.activeProfileId()
    const group = store.activeId ? store.get(store.activeId)?.groupId : undefined
    if (url) openTab(url, profileId, group ?? `${profileId}-main`, true)
    return
  }
  if (action.name === 'new-tab') newTab()
  else if (action.name === 'reopen-tab') reopen(store.activeProfileId(), 1)
  else if (action.name === 'open-last') {
    const [last] = openableMentions()
    if (last) openMention(last)
  } else if (action.name === 'home') {
    homeOpen = true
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

function wirePaletteIpc(): void {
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
  ipcMain.on('files:open', async (e, path) => {
    if (fromChrome(e) && isStr(path) && (await isInside(fileRoots, path))) openFileTab(path)
  })
  // Showing a file in Finder changes nothing, so any existing absolute path is fine, including a typed file: tab.
  ipcMain.on('files:reveal', (e, path) => {
    if (fromChrome(e) && isStr(path) && isAbsolute(path) && existsSync(path)) shell.showItemInFolder(path)
  })
}

/** Deleting a space removes its tabs and wipes its logins and cookies, so it asks first. */
async function deleteSpace(id: string): Promise<void> {
  const space = store.snapshot().profiles.find((p) => p.id === id)
  if (!space || store.snapshot().profiles.length < 2) return
  const tabs = store.snapshot().tabs.filter((tab) => tab.profileId === id).length
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    message: `Delete the space "${space.name}"?`,
    detail: `Its ${tabs} open tab${tabs === 1 ? '' : 's'}, logins and cookies are removed. This cannot be undone.`,
    buttons: ['Cancel', 'Delete'],
    defaultId: 0,
    cancelId: 0
  })
  if (response !== 1) return
  const ids = store.removeProfile(id)
  if (!ids) return
  for (const tabId of ids) {
    destroyView(tabId)
    lastActive.delete(tabId)
  }
  await session.fromPartition(`persist:${id}`).clearStorageData()
  saveSpaces()
  showActive()
}

function wireSpacesIpc(): void {
  ipcMain.on('space-add', (e, name) => {
    if (!fromChrome(e) || !isStr(name)) return
    const space = store.addProfile(name)
    if (!space) return
    saveSpaces()
    openTab(NEW_TAB_URL, space.id, `${space.id}-main`, false)
  })
  ipcMain.on('space-rename', (e, id, name) => {
    if (!fromChrome(e) || !isStr(id) || !isStr(name) || !store.renameProfile(id, name)) return
    saveSpaces()
    emit()
  })
  ipcMain.on('space-menu', (e, id) => {
    if (!fromChrome(e) || !isStr(id)) return
    Menu.buildFromTemplate([{ label: 'Delete space...', click: () => void deleteSpace(id) }]).popup({ window: win })
  })
}

/** Right-click on a tab: share it with an agent that has access to its profile, or take it back. */
function wireTabMenu(): void {
  ipcMain.on('tab-menu', (e, id) => {
    const tab = fromChrome(e) && isStr(id) ? store.get(id) : undefined
    if (!tab || !agentServer) return
    const server = agentServer
    const shared = new Set(server.sharedWith(tab.id))
    const items: Electron.MenuItemConstructorOptions[] = server
      .agents()
      .filter((agent) => agent.profiles.includes(tab.profileId) && !agent.stopped)
      .map((agent) =>
        shared.has(agent.client)
          ? { label: `Stop sharing with ${agent.client}`, click: () => server.setShared(agent.client, tab.id, false) }
          : { label: `Share with ${agent.client}`, click: () => server.setShared(agent.client, tab.id, true) }
      )
    if (items.length === 0) items.push({ label: 'No agent has access to this profile', enabled: false })
    Menu.buildFromTemplate(items).popup({ window: win })
  })
}

function wireIpc(): void {
  wireFilesIpc()
  wireTabMenu()
  wireSpacesIpc()
  wirePaletteIpc()
  ipcMain.handle('state', (e) => (e.sender === win.webContents ? appState() : null))
  ipcMain.on('resume-agents', (e) => {
    if (fromChrome(e)) setAgentsStopped(false)
  })
  ipcMain.on('home', (e, open) => {
    if (!fromChrome(e) || typeof open !== 'boolean') return
    homeOpen = open
    layout()
    emit()
  })
  ipcMain.on('answer-question', (e, id, reply) => {
    if (!fromChrome(e) || !isStr(id) || typeof reply !== 'object' || reply === null) return
    const { kind, text } = reply as { kind?: unknown; text?: unknown }
    if ((kind === 'choice' || kind === 'typed') && isStr(text)) agentServer?.answer(id, { kind, text })
  })
  ipcMain.on('mention-open', (e, id) => {
    const mention = fromChrome(e) && isStr(id) ? openableMentions().find((m) => m.id === id) : undefined
    if (mention) openMention(mention)
  })
  ipcMain.on('agent-stop',(e, client, stop) => {
    if (fromChrome(e) && isStr(client) && typeof stop === 'boolean') agentServer?.setClientStopped(client, stop)
  })
  ipcMain.on('open', (e, input, profileId, groupId, reuse) => {
    if (!fromChrome(e) || !isStr(input) || !isStr(profileId) || !isStr(groupId)) return
    const url = toUrl(input)
    if (url) openTab(url, profileId, groupId, reuse === true)
  })
  ipcMain.on('activate', (e, id) => {
    if (fromChrome(e) && isStr(id) && store.activate(id)) showActive()
  })
  ipcMain.on('close', (e, id) => {
    if (fromChrome(e) && isStr(id)) closeTab(id)
  })
  ipcMain.on('reopen', (e, profileId, count) => {
    if (!fromChrome(e) || !isStr(profileId) || typeof count !== 'number') return
    reopen(profileId, Math.min(Math.max(1, Math.floor(count)), CLOSED_LIMIT))
  })
  ipcMain.on('navigate', (e, id, input) => {
    if (!fromChrome(e) || !isStr(id) || !isStr(input)) return
    const url = toUrl(input)
    if (!url || !store.update(id, { url })) return
    const view = views.get(id)
    if (view) void view.webContents.loadURL(url).catch(() => undefined)
    else showActive()
    emit()
  })
  for (const action of ['back', 'forward', 'reload'] as const) {
    ipcMain.on(action, (e, id) => {
      const wc = fromChrome(e) && isStr(id) ? views.get(id)?.webContents : undefined
      if (!wc) return
      if (action === 'reload') wc.reload()
      else if (action === 'back') wc.navigationHistory.goBack()
      else wc.navigationHistory.goForward()
    })
  }
}

function buildMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      {
        label: 'File',
        submenu: [
          { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: newTab },
          { label: 'Command Bar', accelerator: 'CmdOrCtrl+K', click: togglePalette },
          {
            label: 'Close Tab',
            accelerator: 'CmdOrCtrl+W',
            click: () => store.activeId && closeTab(store.activeId)
          },
          {
            label: 'Reopen Closed Tab',
            accelerator: 'CmdOrCtrl+Shift+T',
            click: () => reopen(store.activeProfileId(), 1)
          }
        ]
      },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      {
        label: 'Agents',
        submenu: [
          {
            label: 'Stop All Agents',
            accelerator: 'CmdOrCtrl+Shift+.',
            enabled: !agentsStopped,
            click: () => setAgentsStopped(true)
          },
          { label: 'Resume Agents', enabled: agentsStopped, click: () => setAgentsStopped(false) }
        ]
      },
      { role: 'windowMenu' }
    ])
  )
}

/** The kill switch. Stopping cuts every agent at once. Only the user resumes, from inside snowy. */
function setAgentsStopped(stopped: boolean): void {
  agentsStopped = stopped
  agentServer?.setPaused(stopped)
  buildMenu()
  emit()
}

function createWindow(): void {
  win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 500,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 16 },
    vibrancy: 'sidebar',
    visualEffectState: 'active',
    backgroundColor: '#00000000',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true
    }
  })
  win.contentView.on('bounds-changed', layout)
  overlay = new Overlay(win)
  win.on('move', placeOverlay)
  setWatched((wcId) => watchedAgentTab()?.webContents.id === wcId)
  onAgentEvent((wcId, event) => {
    if (watchedAgentTab()?.webContents.id === wcId) overlay.send(event)
  })
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
  // --background opens the window without taking focus from the app in front, for scripted runs.
  win.once('ready-to-show', () => (BACKGROUND_START ? win.showInactive() : win.show()))
  win.webContents.once('did-finish-load', () => {
    const first = store.snapshot().profiles[0]
    if (first) store.open(NEW_TAB_URL, first.id, `${first.id}-main`, false)
    showActive()
  })
}

const grantsFile = () => join(app.getPath('userData'), 'grants.json')

function loadGrants(): Grant[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(grantsFile(), 'utf8'))
    return Array.isArray(parsed) ? (parsed as Grant[]) : []
  } catch {
    return []
  }
}

const host: Host = {
  profiles: () => store.snapshot().profiles,
  tabs: (ids) => {
    const wanted = new Set(ids)
    return store
      .snapshot()
      .tabs.filter((tab) => wanted.has(tab.id))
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
    closeTab(id)
    return true
  },
  wc(id) {
    const tab = store.get(id)
    if (!tab) return undefined
    const view = ensureView(id)
    if (tab.sleeping) {
      store.update(id, { sleeping: false })
      emit()
    }
    return view?.webContents
  }
}

const plain = (text: string) => text.replace(/\p{Cc}/gu, ' ').trim() || 'unknown'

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
    { kind: 'write', ...request, what: plain(request.what), sites: request.sites.map(plain) },
    gone
  )
}

async function startAgent(): Promise<void> {
  const grants = new GrantStore(loadGrants())
  const saveGrants = () => writeFileSync(grantsFile(), JSON.stringify(grants.list()), { mode: 0o600 })
  agentServer = await startAgentServer(
    {
      host,
      grants,
      saveGrants,
      confirmConnect,
      confirmWrite,
      recipes: () => loadRecipes(join(app.getPath('userData'), 'recipes')),
      onChange: onAgentsChanged
    },
    socketPath()
  )
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.whenReady().then(async () => {
    await loadRoots()
    wireIpc()
    buildMenu()
    createWindow()
    await startAgent()
    setInterval(sleepIdleTabs, 30_000)
  })
}
app.on('before-quit', () => agentServer?.stop())
app.on('window-all-closed', () => app.quit())
