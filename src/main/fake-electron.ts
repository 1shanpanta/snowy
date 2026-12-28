/**
 * A fake Electron for tests that run the real main process. It copies what Electron 45 does: a
 * session emits session-created once, a destroyed page leaves `view.webContents` undefined,
 * `app.quit()` emits before-quit at once and then closes the windows. A window emits close, which
 * can be prevented, and then closed. It leaves full screen later, not at once.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { EventEmitter } from 'node:events'
import { existsSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export type FakeElectron = {
  dir: string
  app: any
  ipc: Map<string, (...args: any[]) => any>
  windows: any[]
  views: any[]
  sessions: Map<string, any>
  /** Every menu that popped up. */
  menus: any[]
  appMenu: any[]
  /** Every message box that was shown. */
  boxes: any[]
  response: number
  openPaths: string[]
  /** What the save box returns. Empty is a cancel. */
  savePath: string
  /** Every write to the clipboard. */
  copied: unknown[]
  clearStorage: () => Promise<void>
  quits: number
  /** True once a quit was not prevented. */
  quitting: boolean
  appHides: number
  /** Where the mouse pointer is on the screen. */
  cursor: { x: number; y: number }
}

/** Call before each start of the app. */
export function resetFake(fake: FakeElectron, dir: string): void {
  fake.app?.removeAllListeners()
  Object.assign(fake, {
    dir,
    ipc: new Map(),
    windows: [],
    views: [],
    sessions: new Map(),
    menus: [],
    appMenu: [],
    boxes: [],
    response: 1,
    openPaths: [],
    savePath: '',
    copied: [],
    clearStorage: async () => undefined,
    quits: 0,
    quitting: false,
    appHides: 0,
    cursor: { x: 600, y: 300 }
  })
}

/** A download item that a test moves through its states, as Electron does. */
export class FakeDownload extends EventEmitter {
  path = ''
  received = 0
  total = 0
  state = 'progressing'
  paused = false
  /** Whether Chromium can go on with it after it broke off. */
  resumable = false
  cancelled = false
  constructor(
    readonly url: string,
    readonly filename: string
  ) {
    super()
  }
  getURLChain = () => [this.url]
  getURL = () => this.url
  getFilename = () => this.filename
  setSavePath = (path: string) => void (this.path = path)
  getReceivedBytes = () => this.received
  getTotalBytes = () => this.total
  getState = () => this.state
  isPaused = () => this.paused
  canResume = () => this.resumable
  pause = () => void (this.paused = true)
  resume = () => {
    this.paused = false
    this.state = 'progressing'
  }
  cancel = () => {
    this.cancelled = true
    this.finish('cancelled')
  }
  arrive(received: number, total = this.total): void {
    this.received = received
    this.total = total
    this.emit('updated', {}, this.state)
  }
  finish(state: 'completed' | 'cancelled' | 'interrupted'): void {
    this.state = state
    this.emit('done', {}, state)
  }
}

export function fakeElectron(fake: FakeElectron) {
  let nextId = 1

  const sessionOf = (partition: string) => {
    let found = fake.sessions.get(partition)
    if (!found) {
      found = Object.assign(new EventEmitter(), {
        request: null as any,
        check: null as any,
        setPermissionRequestHandler: (fn: any) => (found.request = fn),
        setPermissionCheckHandler: (fn: any) => (found.check = fn),
        display: null as any,
        displayOptions: null as any,
        setDisplayMediaRequestHandler: (fn: any, options: any) => {
          found.display = fn
          found.displayOptions = options
        },
        cleared: [] as unknown[],
        clearStorageData: (options?: unknown) => (found.cleared.push(options), fake.clearStorage()),
        signInsForgotten: 0,
        clearAuthCache: async () => void found.signInsForgotten++,
        getStoragePath: () => `${fake.dir}/Partitions/${partition.replace('persist:', '')}`,
        flushStorageData: () => undefined,
        jar: [] as any[],
        removed: [] as [string, string][],
        cookies: {
          remove: async (url: string, name: string) => void found.removed.push([url, name]),
          flushStore: async () => undefined,
          get: async () => found.jar,
          set: async (cookie: any) => void found.jar.push(cookie)
        },
        completed: null as any,
        webRequest: {
          onCompleted: (fn: any) => (found.completed = fn),
          onErrorOccurred: () => undefined
        }
      })
      fake.sessions.set(partition, found)
      app.emit('session-created', found)
    }
    return found
  }

  class WebContents extends EventEmitter {
    id = nextId++
    loaded: string[] = []
    sent: [string, unknown][] = []
    destroyed = false
    focused = 0
    backgroundThrottling = true
    openHandler: any
    /** What Back, Forward and Stop asked of the page. */
    asked: (string | number)[] = []
    loadingMain = false
    isLoadingMainFrame = () => this.loadingMain
    stop = () => void this.asked.push('stop')
    navigationHistory = {
      goBack: () => void this.asked.push('back'),
      goForward: () => void this.asked.push('forward'),
      goToIndex: (index: number) => void this.asked.push(index),
      canGoBack: (): boolean => this.navigationHistory.getActiveIndex() > 0,
      canGoForward: (): boolean => this.navigationHistory.getActiveIndex() < this.loaded.length - 1,
      // As in Chromium: a page that has not committed counts one entry, but lists none.
      length: () => Math.max(1, this.loaded.length),
      getActiveIndex: () => Math.max(0, this.loaded.length - 1),
      getAllEntries: () => this.loaded.map((url) => ({ url, title: '' })),
      getEntryAtIndex: (index: number) => ({ url: this.loaded[index] ?? '', title: '' }),
      removeEntryAtIndex: (index: number) => this.loaded.splice(index, 1).length > 0,
      restore: ({ entries, index = entries.length - 1 }: { entries: { url: string }[]; index?: number }) => {
        if (index < 0 || index >= entries.length) throw new Error('Invalid index.')
        this.loaded = entries.map((entry) => entry.url)
        this.restored = index
        return Promise.resolve()
      }
    }
    restored: number | undefined
    /** The scripts main ran in the top frame. */
    scripts: string[] = []
    /** What the next script resolves with. A pending one stands for a page that has not answered. */
    scriptDone: Promise<unknown> = Promise.resolve()
    reloads = 0
    prints = 0
    finds: unknown[] = []
    findInPage = (text: string, options: object) => this.finds.push({ text, ...options })
    stopFindInPage = (action: string) => void this.finds.push(action)
    debugger = Object.assign(new EventEmitter(), {
      attach: () => undefined,
      detach: () => undefined,
      isAttached: () => false,
      sendCommand: async () => ({})
    })
    constructor(readonly session: any) {
      super()
    }
    loadOptions: object | undefined
    loadURL = async (url: string, options?: object) => {
      this.loadOptions = options
      this.loaded.push(url)
    }
    getURL = () => this.loaded.at(-1) ?? ''
    /** The addresses of the frames inside the page. */
    frames: string[] = []
    /** The address of the document on screen. A test sets it when a load has not committed. */
    committed: string | undefined
    get mainFrame() {
      return {
        url: this.committed ?? this.getURL(),
        framesInSubtree: [this.getURL(), ...this.frames].map((url) => ({ url })),
        executeJavaScript: (code: string) => (this.scripts.push(code), this.scriptDone)
      }
    }
    getTitle = () => 'page'
    zoomFactor = 1
    getZoomFactor = () => this.zoomFactor
    setZoomFactor = (factor: number) => void (this.zoomFactor = factor)
    getZoomLevel = () => Math.log(this.zoomFactor) / Math.log(1.2)
    setZoomLevel = (level: number) => void (this.zoomFactor = 1.2 ** level)
    isDestroyed = () => this.destroyed
    isCurrentlyAudible = () => false
    audioMuted = false
    setAudioMuted = (muted: boolean) => void (this.audioMuted = muted)
    setWindowOpenHandler = (fn: any) => void (this.openHandler = fn)
    focus = () => void this.focused++
    /** The page came from a form, so reload() starts no load. */
    fromForm = false
    loading = false
    isLoading = () => this.loading
    reload = () => {
      this.reloads++
      this.loading = !this.fromForm
    }
    /** The end of the process arrives later, as render-process-gone, which a test emits. */
    crashes = 0
    forcefullyCrashRenderer = () => void this.crashes++
    print = () => void this.prints++
    contentType = 'text/html'
    executeJavaScriptInIsolatedWorld = async () => this.contentType
    /** Where the page was saved. A path in a folder that is missing gets no file, and no error. */
    saves: string[] = []
    savePage = async (path: string) => {
      this.saves.push(path)
      if (existsSync(dirname(path))) writeFileSync(path, '')
    }
    downloads: string[] = []
    downloadURL = (url: string) => void this.downloads.push(url)
    /** The options of the last open, or null while the developer tools are closed. */
    tools: { options: object | undefined } | null = null
    /** The scripts that ran in the developer tools. */
    toolScripts: string[] = []
    devToolsWebContents: { executeJavaScript: (script: string) => Promise<void> } | null = null
    isDevToolsOpened = () => this.tools !== null
    openDevTools = (options?: object) => {
      this.tools = { options }
      // The tools load later, as in Electron.
      setImmediate(() => {
        this.devToolsWebContents = { executeJavaScript: async (script) => void this.toolScripts.push(script) }
        this.emit('devtools-opened')
      })
    }
    closeDevTools = () => {
      this.tools = null
      this.devToolsWebContents = null
    }
    capturePage = async () => ({ isEmpty: () => true })
    send = (channel: string, value: unknown) => void this.sent.push([channel, value])
    /** The page has work that is not saved, so it objects to a close that asks. */
    unsaved = false
    close = (options?: { waitForBeforeUnload: boolean }) => {
      let leave = !options?.waitForBeforeUnload || !this.unsaved
      if (!leave) this.emit('will-prevent-unload', { preventDefault: () => (leave = true) })
      if (!leave) return
      this.destroyed = true
      this.emit('destroyed')
    }
  }

  class WebContentsView {
    private page: WebContents
    visible = false
    bounds = { x: 0, y: 0, width: 0, height: 0 }
    /** The size the view had when it joined the window. */
    attached: { width: number; height: number } | null = null
    constructor(readonly options: any) {
      this.page = options.webContents ?? new WebContents(sessionOf(options.webPreferences.partition))
      this.page.backgroundThrottling = options.webPreferences?.backgroundThrottling ?? true
      fake.views.push(this)
    }
    get webContents() {
      return this.page.destroyed ? undefined : this.page
    }
    setVisible = (visible: boolean) => void (this.visible = visible)
    setBounds = (bounds: WebContentsView['bounds']) => void (this.bounds = bounds)
    getBounds = () => this.bounds
    radius = 0
    setBorderRadius = (radius: number) => void (this.radius = radius)
  }

  class View {
    bounds = { x: 0, y: 0, width: 0, height: 0 }
    colours: string[] = []
    setBounds = (bounds: View['bounds']) => void (this.bounds = bounds)
    setBackgroundColor = (colour: string) => void this.colours.push(colour)
  }

  class BrowserWindow extends EventEmitter {
    webContents = new WebContents(sessionOf('default'))
    contentView = Object.assign(new EventEmitter(), {
      pixels: [] as View[],
      addChildView(view: WebContentsView | View) {
        if (view instanceof View) return void this.pixels.push(view)
        const { width, height } = view.bounds
        view.attached = { width, height }
      },
      removeChildView(view: unknown) {
        this.pixels = this.pixels.filter((pixel) => pixel !== view)
      }
    })
    destroyed = false
    visible = false
    fullScreen = false
    /** Whether the keyboard goes to this window. A test sets it to false for an app in the background. */
    focused = true
    isFocused = () => this.focused
    file = ''
    query: any
    constructor(readonly options: any) {
      super()
      fake.windows.push(this)
    }
    loadFile = async (file: string, extra?: { query: unknown }) => {
      this.file = file
      this.query = extra?.query
    }
    loadURL = async (url: string) => void (this.file = url)
    getContentBounds = () => ({ x: 0, y: 0, width: 1280, height: 800 })
    getBounds = () => this.getContentBounds()
    bounds: any
    setBounds = (bounds: any) => void (this.bounds = bounds)
    progress = -1
    setProgressBar = (progress: number) => void (this.progress = progress)
    vibrancy: string | null = null
    setVibrancy = (type: string | null) => void (this.vibrancy = type)
    setIgnoreMouseEvents = () => undefined
    setAlwaysOnTop = () => undefined
    setVisibleOnAllWorkspaces = () => undefined
    isDestroyed = () => this.destroyed
    isVisible = () => this.visible
    isMinimized = () => false
    focus = () => void (this.focused = true)
    show = () => {
      this.visible = true
      this.emit('show')
    }
    showInactive = () => this.show()
    hide = () => {
      this.visible = false
      this.emit('hide')
    }
    isFullScreen = () => this.fullScreen
    setFullScreen = (on: boolean) =>
      void setImmediate(() => {
        this.fullScreen = on
        this.emit(on ? 'enter-full-screen' : 'leave-full-screen')
      })
    close = () => {
      if (this.destroyed) return
      let prevented = false
      this.emit('close', { preventDefault: () => (prevented = true) })
      if (!prevented) this.destroy()
    }
    destroy = () => {
      if (this.destroyed) return
      this.destroyed = true
      this.emit('closed')
      for (const child of fake.windows) if (child.options?.parent === this) child.destroy()
    }
  }

  const app: any = Object.assign(new EventEmitter(), {
    name: 'snowy',
    commandLine: { appendSwitch: () => undefined },
    getPath: (name: string) => (name === 'userData' ? fake.dir : `${fake.dir}/${name}`),
    getAppPath: () => fake.dir,
    getVersion: () => '0.0.0',
    isPackaged: false,
    defaults: [] as string[],
    isDefaultProtocolClient: (scheme: string) => app.defaults.includes(scheme),
    setAsDefaultProtocolClient: (scheme: string) => app.defaults.push(scheme) > 0,
    requestSingleInstanceLock: () => true,
    whenReady: async () => undefined,
    dock: { setBadge: () => undefined, bounce: () => undefined },
    hide: () => void fake.appHides++,
    quit: () => {
      // The cap ends a quit loop, which would freeze the test run.
      if (fake.quitting || ++fake.quits >= 100) return
      let prevented = false
      app.emit('before-quit', { preventDefault: () => (prevented = true) })
      if (prevented) return
      fake.quitting = true
      for (const window of fake.windows) window.close()
    }
  })
  fake.app = app

  return {
    app,
    BrowserWindow,
    View,
    WebContentsView,
    ipcMain: Object.assign(new EventEmitter(), {
      on: (channel: string, fn: any) => void fake.ipc.set(channel, fn),
      off: () => undefined,
      handle: (channel: string, fn: any) => void fake.ipc.set(channel, fn)
    }),
    session: { fromPartition: sessionOf },
    screen: { getCursorScreenPoint: () => fake.cursor },
    dialog: {
      showMessageBoxSync: (_parent: unknown, options: unknown) => {
        fake.boxes.push(options)
        return fake.response
      },
      showMessageBox: async (_parent: unknown, options: unknown) => {
        fake.boxes.push(options)
        return { response: fake.response }
      },
      showSaveDialog: async (_parent: unknown, options: unknown) => {
        fake.boxes.push(options)
        return { canceled: !fake.savePath, filePath: fake.savePath }
      },
      showOpenDialog: async () => ({ canceled: fake.openPaths.length === 0, filePaths: fake.openPaths })
    },
    Menu: {
      setApplicationMenu: (menu: any) => void (fake.appMenu = menu),
      buildFromTemplate: (items: any[]) => Object.assign([...items], { popup: () => void fake.menus.push(items) })
    },
    clipboard: {
      writeText: (text: string) => void fake.copied.push({ text }),
      write: async (items: { data: unknown }[]) => void fake.copied.push(...items.map((item) => item.data))
    },
    ClipboardItem: class {
      constructor(readonly data: unknown) {}
    },
    shell: { showItemInFolder: () => undefined, openExternal: () => undefined },
    nativeImage: {
      // One blue pixel.
      createFromBuffer: () => ({ resize: () => ({ toBitmap: () => Uint8Array.from([230, 60, 20, 255]) }) })
    }
  }
}
