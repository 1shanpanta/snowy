import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import type { WebContents } from 'electron'
import { lineSplitter } from '../../shared/socket'
import type { WireResponse } from '../../shared/tools'
import type { DeviceAccess } from './device-tools'
import { GrantStore } from './grants'
import { PageLogs } from './page-log'
import { startAgentServer, type AgentServer, type ServerDeps } from './server'
import type { Host } from './tools'

/** Shared fakes for the agent server tests: a page behind the debugger, a socket peer and a running server. */
export const tick = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms))

class FakeInput {}
Object.assign(globalThis, { HTMLInputElement: FakeInput, HTMLTextAreaElement: class {} })

/** One field of the page. It runs the real functions that snowy sends, with itself as `this`. */
export class FakeField extends FakeInput {
  text = ''
  selected = false
  css: Record<string, string> = {}
  disabled = false
  isContentEditable = false
  select?: () => void
  style = { setProperty: (name: string, value: string) => void (this.css[name] = value) }

  constructor(
    private page: FakePage,
    readonly ref: number,
    public type = 'text'
  ) {
    super()
    this.select = () => (this.selected = true)
  }

  focus() {
    if (!this.disabled) this.page.focused = this
  }
  /** Every point of the page holds the cover, or this field when there is none. */
  getRootNode() {
    return { elementFromPoint: () => this.page.cover ?? this }
  }
  scrollIntoView() {}
  getBoundingClientRect() {
    return { height: 10 }
  }
  /** The page scripts ask about focus only. */
  matches(selector: string) {
    return selector === ':focus' && this.page.focused === this
  }
  /** As Chromium does: a selection is replaced, and with none the caret of a fresh focus is at the start. */
  insert(text: string) {
    this.text = this.selected ? text : text + this.text
    this.selected = false
  }
}

export class FakePage extends EventEmitter {
  id = 1
  url = 'https://a.test/form'
  /** Chromium gives each loaded document its own loader id. */
  loaderId = 1
  title = 'Test page'
  fields = new Map<number, FakeField>()
  focused: FakeField | null = null
  /** The page text before the editable boxes. */
  text = 'Page text'
  /** The page text a person cannot see, and the node ids of such elements. */
  hiddenText = ''
  hiddenNodes: number[] = []
  /** What lies on top of every field. */
  cover: object | null = null
  /** Every call that changes the page, with the address it landed on. */
  writes: { method: string; url: string }[] = []
  calls: { method: string; params: Record<string, unknown> | undefined }[] = []
  scrollY = 0
  screenScale = 1
  /** The quads of every element, and the node id each selector finds. */
  quads = [[0, 0, 10, 0, 10, 10, 0, 10]]
  selectors: Record<string, number> = { '#field': 7 }
  /** The request listeners snowy put on the session of the page. */
  completed?: (details: object) => void
  errored?: (details: object) => void
  session = {
    webRequest: {
      onCompleted: (fn: (details: object) => void) => void (this.completed = fn),
      onErrorOccurred: (fn: (details: object) => void) => void (this.errored = fn)
    }
  }
  outlineDelay = 0
  /** The node ids the page script finds as secret fields. */
  secretRefs: number[] = []
  /** Boxes of the filled secret fields, by debugger session. '' is the top page. */
  boxes: Record<string, number[][]> = {}
  /** A frame of another site, as the debugger announces it. */
  otherSite?: { sessionId: string; targetInfo: { type: string; targetId: string } }
  private events = new EventEmitter()
  isDestroyed = () => false
  isLoading = () => false
  getURL = () => this.url
  getTitle = () => this.title
  getZoomFactor = () => 1
  executeJavaScript = async () => false
  /** The developer tools of the page, while the user has them open. */
  devToolsWebContents: { executeJavaScript: (script: string) => Promise<unknown> } | null = null
  isDevToolsOpened = () => this.devToolsWebContents !== null
  loadURL = async (url: string) => {
    this.url = url
    this.loaderId++
    this.emit('did-stop-loading')
  }

  constructor() {
    super()
    this.add(7)
  }

  add(ref: number, type = 'text'): FakeField {
    const field = new FakeField(this, ref, type)
    this.fields.set(ref, field)
    return field
  }

  debugger = {
    attach: () => undefined,
    detach: () => undefined,
    isAttached: () => true,
    on: (event: string, listener: (...args: unknown[]) => void) => this.events.on(event, listener),
    off: (event: string, listener: (...args: unknown[]) => void) => this.events.off(event, listener),
    sendCommand: async (method: string, params?: Record<string, unknown>, sessionId = ''): Promise<unknown> => {
      this.calls.push({ method, params })
      if (['Input.insertText', 'DOM.setFileInputFiles'].includes(method) || params?.['type'] === 'mousePressed') {
        this.writes.push({ method, url: this.url })
      }
      if (method === 'Target.setAutoAttach' && this.otherSite && !sessionId) {
        // Chromium announces each frame once.
        this.events.emit('message', {}, 'Target.attachedToTarget', this.otherSite, '')
        this.otherSite = undefined
      }
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 1 }
      if (method === 'Runtime.getProperties') {
        if (params?.['objectId'] === 'hidden-nodes') return { result: this.hiddenNodes.map((node) => ({ value: { objectId: String(node) } })) }
        return { result: this.secretRefs.map((ref, i) => ({ name: String(i), value: { objectId: String(ref) } })) }
      }
      if (method === 'DOM.describeNode') return { node: { backendNodeId: Number(params?.['objectId'] ?? params?.['nodeId']) } }
      if (method === 'DOM.getDocument') return { root: { nodeId: 1 } }
      if (method === 'DOM.querySelector') return { nodeId: this.selectors[String(params?.['selector'])] ?? 0 }
      if (method === 'DOM.getFrameOwner') return { backendNodeId: 1 }
      if (method === 'DOM.getBoxModel') return { model: { content: [100, 200] } }
      if (method === 'Runtime.evaluate') {
        const expression = String(params?.['expression'])
        // The page scripts need layout, so this answers for them.
        const call = /\}\)\((\d+), (\d+), (true|false)\)$/.exec(expression)
        if (params?.['returnByValue'] === false) return { result: { objectId: expression.includes('unseen') ? 'hidden-nodes' : 'fields' } }
        if (!call) return { result: { value: this.boxes[sessionId] ?? [] } }
        const [offset, length, onlyHidden] = [Number(call[1]), Number(call[2]), call[3] === 'true']
        const editable = [...this.fields.values()].filter((f) => f.isContentEditable).map((f) => f.text)
        const all = onlyHidden ? this.hiddenText : [this.text, ...editable].join('\n')
        const hidden = onlyHidden ? 0 : this.hiddenText.length
        return { result: { value: { text: all.slice(offset, offset + length), total: all.length, hidden } } }
      }
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', loaderId: String(this.loaderId) } } }
      if (method === 'DOM.resolveNode') return { object: { objectId: String(params?.['backendNodeId']) } }
      if (method === 'DOM.getContentQuads') return { quads: this.quads }
      if (method === 'Page.getLayoutMetrics') {
        const cssVisualViewport = { offsetX: 0, offsetY: 0, pageX: 0, pageY: this.scrollY, clientWidth: 1280, clientHeight: 800 }
        return { visualViewport: { clientWidth: 1280 * this.screenScale }, cssVisualViewport }
      }
      if (method === 'Page.captureScreenshot') return { data: 'AAAA' }
      if (method === 'Runtime.callFunctionOn') {
        const field = this.fields.get(Number(params?.['objectId']))!
        const selection = { selectAllChildren: () => (field.selected = true) }
        const fn = new Function('getSelection', `return (${String(params?.['functionDeclaration'])})`)
        const args = ((params?.['arguments'] ?? []) as { value: unknown }[]).map((arg) => arg.value)
        return { result: { value: fn(() => selection).call(field, ...args) as unknown } }
      }
      if (method === 'Input.insertText') this.focused?.insert(String(params?.['text']))
      if (method === 'Accessibility.getFullAXTree') {
        if (this.outlineDelay) await tick(this.outlineDelay)
        return {
          nodes: [...this.fields.values()].map((field) => ({
            role: { value: 'textbox' },
            name: { value: `Field ${field.ref}` },
            backendDOMNodeId: field.ref,
            value: { value: field.text }
          }))
        }
      }
      return {}
    }
  }

  get wc(): WebContents {
    return this as unknown as WebContents
  }
}

export class Peer {
  closed = false
  private pending = new Map<number, (r: WireResponse) => void>()
  private nextId = 1

  private constructor(private conn: net.Socket) {
    conn.on(
      'data',
      lineSplitter((line) => {
        const response = JSON.parse(line) as WireResponse
        this.pending.get(response.id)?.(response)
      })
    )
    conn.on('close', () => (this.closed = true))
    conn.on('error', () => undefined)
  }

  static open(path: string): Promise<Peer> {
    return new Promise((resolve) => {
      const conn = net.connect(path, () => resolve(new Peer(conn)))
    })
  }

  send(tool: string, args: unknown = {}): Promise<WireResponse> {
    const id = this.nextId++
    return new Promise((resolve) => {
      this.pending.set(id, resolve)
      this.conn.write(JSON.stringify({ id, tool, args }) + '\n')
    })
  }

  close(): void {
    this.conn.destroy()
  }
}

export type FakeTab = { id: string; profile: string; owner: string | null; url?: string }

export class Rig {
  page = new FakePage()
  spaces = [{ id: 'a', name: 'A' }]
  tabs: FakeTab[] = [{ id: 'tab', profile: 'a', owner: null }]
  grants = new GrantStore()
  logs = new PageLogs()
  /** Every picture the server asked to save. */
  saved: string[][] = []
  /** Set it before `start` for a test of the device tools. */
  devices?: DeviceAccess
  agents!: AgentServer
  private opened = 0
  dir = mkdtempSync('/tmp/snowy-test-')
  path = join(this.dir, 'agent.sock')

  async start(deps: Partial<ServerDeps> = {}): Promise<this> {
    const host = {
      devices: this.devices,
      keepDrawing: () => () => undefined,
      saveShot: (client: string, name: string, image: string) => {
        this.saved.push([client, name, image])
        return `/saved/${name}.jpg`
      },
      wc: (id: string) => (this.tabs.some((tab) => tab.id === id) ? this.page.wc : undefined),
      readLog: (_id: string, ...read: [string, 'console' | 'network', boolean, (url: string) => boolean]) =>
        this.logs.read(this.page.wc, ...read),
      profiles: () => this.spaces,
      tabs: (ids: Iterable<string>) => {
        const wanted = new Set(ids)
        return this.tabs
          .filter((tab) => wanted.has(tab.id))
          .map((tab) => ({ ...tab, title: tab.id, url: tab.url ?? this.page.url, sleeping: false }))
      },
      newTab: (profile: string, url: string, owner: string) => {
        const id = `tab-${++this.opened}`
        this.tabs.push({ id, profile, owner, url })
        return id
      },
      // The same rule as the real host in src/main/index.ts.
      closeTab: (id: string) => {
        const tab = this.tabs.find((t) => t.id === id)
        if (!tab || tab.owner === null) return false
        this.tabs = this.tabs.filter((t) => t !== tab)
        return true
      }
    } as unknown as Host
    this.agents = await startAgentServer(
      {
        host,
        // So the refs of the first page are its node ids.
        firstRef: 0,
        grants: this.grants,
        saveGrants: () => undefined,
        stops: { paused: false, clients: [] },
        saveStops: () => undefined,
        confirmConnect: async () => true,
        confirmWrite: async () => true,
        askSecret: async () => 'hunter2',
        recipes: () => ({ recipes: [], skipped: [] }),
        onChange: () => undefined,
        ...deps
      },
      this.path
    )
    return this
  }

  async connect(client: string, profiles?: string[]): Promise<string> {
    const asker = await Peer.open(this.path)
    const granted = await asker.send('connect', { client, ...(profiles ? { profiles } : {}) })
    asker.close()
    if (!granted.ok) throw new Error(granted.error)
    return (granted.result as { key: string }).key
  }

  async hello(client: string, key: string, session?: string): Promise<Peer> {
    const live = await Peer.open(this.path)
    const response = await live.send('hello', { client, key, session })
    if (!response.ok) throw new Error(response.error)
    return live
  }

  /** A connected agent that may use the tab `tab`. */
  async agent(client = 'bot'): Promise<Peer> {
    const live = await this.hello(client, await this.connect(client))
    this.agents.setShared(client, 'tab', true)
    return live
  }

  stop(): void {
    this.agents.stop()
    rmSync(this.dir, { recursive: true, force: true })
  }
}
