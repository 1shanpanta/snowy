import { EventEmitter } from 'node:events'
import { mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { lineSplitter } from '../../shared/socket'
import type { WireResponse } from '../../shared/tools'
import { GrantStore } from './grants'
import type { RecipeLibrary } from './recipes'
import { startAgentServer, type AgentServer, type SecretRequest } from './server'
import type { Host } from './tools'

/** Ids of tabs that exist in the fake browser. Each is in profile "a". */
let existing: string[] = []
let library: RecipeLibrary = { recipes: [], skipped: [] }
const tabIn = (id: string, profile = 'a') => ({ id, profile, title: id, url: 'https://a.test/', owner: null, sleeping: false })
/** Spaces the fake browser has. A test adds one to act as a space made after the grant. */
let spaces = [{ id: 'a', name: 'A' }]
/** The page of a tab, as far as a tool looks at it. */
class FakePage extends EventEmitter {
  url = 'https://a.test/login'
  hasPassword = true
  isDestroyed = () => false
  isLoading = () => false
  getURL = () => this.url
  getTitle = () => 'Test page'
  executeJavaScript = async () => this.hasPassword
  id = 1
  getZoomFactor = () => 1
  /** The text of the one field of the page, ref 7. It shows in the outline like any plain text field. */
  fieldValue = ''
  fieldFocusable = true
  debugger = {
    attach: () => undefined,
    detach: () => undefined,
    isAttached: () => true,
    sendCommand: async (method: string, params?: { text?: string }): Promise<unknown> => {
      if (method === 'Runtime.evaluate') return { result: { value: 1280 } }
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', loaderId: '1' } } }
      if (method === 'DOM.resolveNode') return { object: { objectId: 'field' } }
      if (method === 'Runtime.callFunctionOn') return { result: { value: this.fieldFocusable } }
      if (method === 'Input.insertText') this.fieldValue = params?.text ?? ''
      if (method === 'Accessibility.getFullAXTree') {
        const value = this.fieldValue ? { value: { value: this.fieldValue } } : {}
        return { nodes: [{ role: { value: 'textbox' }, name: { value: 'API token' }, backendDOMNodeId: 7, ...value }] }
      }
      return {}
    }
  }
  /** The user signs in: the form goes and the page moves on. */
  signIn() {
    this.hasPassword = false
    this.url = 'https://a.test/home?token=secret'
    this.emit('did-stop-loading')
  }
}
let page = new FakePage()
const host = {
  wc: () => page,
  profiles: () => spaces,
  tabs: (ids: Iterable<string>) => [...ids].filter((id) => existing.includes(id)).map((id) => tabIn(id))
} as unknown as Host

class Peer {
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
  }

  static open(path: string): Promise<Peer> {
    return new Promise((resolve) => {
      const conn = net.connect(path, () => resolve(new Peer(conn)))
    })
  }

  send(tool: string, args: unknown): Promise<WireResponse> {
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

let dir: string
let path: string
let agents: AgentServer
let stop: () => void
let saves: number
/** What the secret card does next, and the requests it was shown. */
let secretReply: () => Promise<string | null>
let secretRequests: SecretRequest[]
let secretGone: AbortSignal | undefined

beforeEach(async () => {
  secretReply = async () => 'hunter2'
  secretRequests = []
  dir = mkdtempSync('/tmp/snowy-test-')
  path = join(dir, 'agent.sock')
  saves = 0
  existing = []
  spaces = [{ id: 'a', name: 'A' }]
  page = new FakePage()
  library = { recipes: [], skipped: [] }
  const server = await startAgentServer(
    {
      host,
      grants: new GrantStore(),
      saveGrants: () => saves++,
      stops: { paused: false, clients: [] },
      saveStops: () => undefined,
      confirmConnect: async () => true,
      confirmWrite: async () => true,
      askSecret: (request, gone) => {
        secretRequests.push(request)
        secretGone = gone
        return secretReply()
      },
      recipes: () => library,
      onChange: () => undefined
    },
    path
  )
  agents = server
  stop = () => server.stop()
})

afterEach(() => {
  stop()
  rmSync(dir, { recursive: true, force: true })
})

async function pair(client: string): Promise<{ key: string; live: Peer }> {
  const asker = await Peer.open(path)
  const granted = await asker.send('connect', { client, from: { cwd: '/x', parent: 'test' } })
  asker.close()
  const key = (granted.ok ? (granted.result as { key: string }) : { key: '' }).key
  const live = await Peer.open(path)
  expect((await live.send('hello', { client, key })).ok).toBe(true)
  return { key, live }
}

const tick = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms))

describe('ask_user', () => {
  it('shows the question to the app and returns the answer to the agent that asked', async () => {
    const { live } = await pair('claude-code')
    const asked = live.send('ask_user', { question: 'Deploy now?', options: ['Yes', 'No'] })
    await tick()
    const [question] = agents.questions()
    expect(question).toMatchObject({ client: 'claude-code', text: 'Deploy now?', options: ['Yes', 'No'] })
    expect(agents.answer(question!.id, { kind: 'choice', text: 'No' })).toBe(true)
    expect(await asked).toMatchObject({ ok: true, result: { kind: 'choice', text: 'No' } })
    expect(agents.questions()).toEqual([])
  })

  it('drops the question when the agent disconnects', async () => {
    const { live } = await pair('claude-code')
    void live.send('ask_user', { question: 'Still there?' })
    await tick()
    expect(agents.questions()).toHaveLength(1)
    live.close()
    await tick()
    expect(agents.questions()).toEqual([])
  })

  it('rejects an empty question and more than 4 options', async () => {
    const { live } = await pair('claude-code')
    expect((await live.send('ask_user', { question: '' })).ok).toBe(false)
    expect((await live.send('ask_user', { question: 'x', options: ['1', '2', '3', '4', '5'] })).ok).toBe(false)
  })
})

describe('sharing a tab', () => {
  it('lets the agent list a tab the user shared, and not before', async () => {
    existing = ['mine']
    const { live } = await pair('claude-code')
    expect(await live.send('list_tabs', {})).toMatchObject({ ok: true, result: [] })
    expect(agents.setShared('claude-code', 'mine', true)).toBe(true)
    expect(agents.sharedWith('mine')).toEqual(['claude-code'])
    expect(await live.send('list_tabs', {})).toMatchObject({ ok: true, result: [{ id: 'mine' }] })
  })

  it('takes the tab back', async () => {
    existing = ['mine']
    const { live } = await pair('claude-code')
    agents.setShared('claude-code', 'mine', true)
    agents.setShared('claude-code', 'mine', false)
    expect(agents.sharedWith('mine')).toEqual([])
    expect(await live.send('list_tabs', {})).toMatchObject({ ok: true, result: [] })
  })

  it('refuses a tab that does not exist and an agent with no grant', async () => {
    existing = ['mine']
    await pair('claude-code')
    expect(agents.setShared('claude-code', 'gone', true)).toBe(false)
    expect(agents.setShared('stranger', 'mine', true)).toBe(false)
  })
})

describe('wait_for_signin', () => {
  async function sharedTab() {
    existing = ['login-tab']
    const { live } = await pair('claude-code')
    agents.setShared('claude-code', 'login-tab', true)
    return live
  }

  it('shows the agent as waiting, then returns by itself after the user signs in', async () => {
    const live = await sharedTab()
    const waiting = live.send('wait_for_signin', { tabId: 'login-tab' })
    await tick()
    expect(agents.agents()[0]).toMatchObject({ waiting: 'signin', step: 'waiting on you: sign in' })
    page.signIn()
    // The query of the page address, which can carry a token, never reaches the agent.
    expect(await waiting).toMatchObject({ ok: true, result: { status: 'signed-in', url: 'https://a.test/home' } })
    expect(agents.agents()[0]).toMatchObject({ waiting: null, step: null })
  })

  it('returns at once when the page is not a login wall', async () => {
    const live = await sharedTab()
    page.hasPassword = false
    page.url = 'https://a.test/home'
    expect(await live.send('wait_for_signin', { tabId: 'login-tab' })).toMatchObject({
      ok: true,
      result: { status: 'signed-in' }
    })
  })

  it('goes on when the user presses Continue on a page the guess got wrong', async () => {
    const live = await sharedTab()
    const waiting = live.send('wait_for_signin', { tabId: 'login-tab' })
    await tick()
    expect(agents.releaseWait('claude-code')).toBe(true)
    expect(await waiting).toMatchObject({ ok: true, result: { status: 'continued' } })
    expect(agents.releaseWait('claude-code')).toBe(false)
  })

  it('stops waiting when the agent disconnects', async () => {
    const live = await sharedTab()
    void live.send('wait_for_signin', { tabId: 'login-tab' })
    await tick()
    live.close()
    await tick()
    expect(agents.agents()[0]?.waiting).toBeNull()
    expect(page.listenerCount('did-stop-loading')).toBe(0)
  })

  it('refuses a timeout over 600 seconds and a tab the agent may not use', async () => {
    const live = await sharedTab()
    expect((await live.send('wait_for_signin', { tabId: 'login-tab', timeout: 601 })).ok).toBe(false)
    expect((await live.send('wait_for_signin', { tabId: 'not-mine' })).ok).toBe(false)
  })
})

describe('request_secret', () => {
  const ask = { tabId: 'login-tab', ref: 7, label: 'GitHub token' }

  async function sharedTab() {
    existing = ['login-tab']
    const { live } = await pair('claude-code')
    agents.setShared('claude-code', 'login-tab', true)
    return live
  }

  it('puts the value the user typed into the field and never returns it to the agent', async () => {
    const live = await sharedTab()
    const response = await live.send('request_secret', ask)
    expect(response).toMatchObject({ ok: true, result: { filled: true } })
    expect(page.fieldValue).toBe('hunter2')
    expect(JSON.stringify(response)).not.toContain('hunter2')
    expect(secretRequests).toEqual([
      { client: 'claude-code', site: 'a.test', field: 'API token', label: 'GitHub token' }
    ])
  })

  it('keeps the value out of read_page, find and the saved action result', async () => {
    const live = await sharedTab()
    page.fieldValue = 'visible-before'
    expect(JSON.stringify(await live.send('read_page', { tabId: 'login-tab' }))).toContain('visible-before')

    const filled = await live.send('request_secret', ask)
    const outline = await live.send('read_page', { tabId: 'login-tab' })
    expect(outline).toMatchObject({ ok: true, result: { outline: [{ ref: 7, role: 'textbox', name: 'API token' }] } })
    const found = await live.send('find', { tabId: 'login-tab', query: 'token' })
    const status = await live.send('action_status', { actionId: (filled as { actionId: string }).actionId })
    for (const seen of [outline, found, status]) expect(JSON.stringify(seen)).not.toContain('hunter2')
  })

  it('types nothing when the user cancels, and does not ask again at once', async () => {
    const live = await sharedTab()
    secretReply = async () => null
    expect(await live.send('request_secret', ask)).toMatchObject({ ok: true, result: { filled: false } })
    expect(page.fieldValue).toBe('')
    expect(await live.send('request_secret', ask)).toMatchObject({ ok: false, error: expect.stringContaining('cancelled') })
    expect(secretRequests).toHaveLength(1)
  })

  it('shows one card at a time for one agent', async () => {
    const live = await sharedTab()
    let release: (value: string) => void = () => undefined
    secretReply = () => new Promise((resolve) => (release = resolve))
    const first = live.send('request_secret', ask)
    await tick()
    expect(await live.send('request_secret', ask)).toMatchObject({ ok: false, error: expect.stringContaining('already open') })
    release('hunter2')
    expect(await first).toMatchObject({ ok: true, result: { filled: true } })
  })

  it('refuses a ref that is not a text field without asking the user', async () => {
    const live = await sharedTab()
    expect(await live.send('request_secret', { ...ask, ref: 99 })).toMatchObject({ ok: false })
    expect(secretRequests).toEqual([])
  })

  it('says so when the field takes no focus, and types nothing', async () => {
    const live = await sharedTab()
    page.fieldFocusable = false
    expect(await live.send('request_secret', ask)).toMatchObject({ ok: false, error: expect.stringContaining('focus') })
    expect(page.fieldValue).toBe('')
  })

  it('closes the card when the agent disconnects', async () => {
    const live = await sharedTab()
    secretReply = () => new Promise(() => undefined)
    void live.send('request_secret', ask)
    await tick()
    expect(secretGone?.aborted).toBe(false)
    live.close()
    await tick()
    expect(secretGone?.aborted).toBe(true)
  })
})

describe('adding a space to a grant', () => {
  const ids = (response: WireResponse) => (response.ok ? (response.result as { id: string }[]).map((p) => p.id) : [])

  it('gives a live agent the new space without a new pairing', async () => {
    const { key, live } = await pair('claude-code')
    spaces = [...spaces, { id: 'b', name: 'B' }]
    expect(ids(await live.send('list_profiles', {}))).toEqual(['a'])
    const before = saves
    expect(agents.addProfile('claude-code', 'b')).toBe(true)
    expect(saves).toBe(before + 1)
    expect(ids(await live.send('list_profiles', {}))).toEqual(['a', 'b'])
    expect(agents.agents()[0]?.profiles).toEqual(['a', 'b'])

    const later = await Peer.open(path)
    expect((await later.send('hello', { client: 'claude-code', key })).ok).toBe(true)
    expect(ids(await later.send('list_profiles', {}))).toEqual(['a', 'b'])
    later.close()
  })

  it('refuses a space that does not exist and an agent with no grant', async () => {
    await pair('claude-code')
    spaces = [...spaces, { id: 'b', name: 'B' }]
    expect(agents.addProfile('claude-code', 'nope')).toBe(false)
    expect(agents.addProfile('stranger', 'b')).toBe(false)
    expect(agents.agents()[0]?.profiles).toEqual(['a'])
  })

  it('leaves another agent without the space', async () => {
    await pair('first-agent')
    const second = await pair('second-agent')
    spaces = [...spaces, { id: 'b', name: 'B' }]
    agents.addProfile('first-agent', 'b')
    expect(ids(await second.live.send('list_profiles', {}))).toEqual(['a'])
  })
})

describe('inbox', () => {
  const page = { kind: 'tab' as const, url: 'https://a.test/', title: 'A page', selection: 'hello' }

  it('gives the agent what the user sent, once, and shows the unread count on Home', async () => {
    const { live } = await pair('claude-code')
    expect(agents.send('claude-code', 'a', page)).toBe(true)
    expect(agents.agents()[0]).toMatchObject({ client: 'claude-code', inbox: 1 })
    const first = await live.send('inbox', {})
    expect(first).toMatchObject({ ok: true, result: { items: [{ kind: 'tab', url: 'https://a.test/', selection: 'hello' }] } })
    expect(agents.agents()[0]).toMatchObject({ inbox: 0 })
    expect(await live.send('inbox', {})).toMatchObject({ ok: true, result: { items: [] } })
  })

  it('keeps one agent from reading another agent items', async () => {
    const first = await pair('first-agent')
    const second = await pair('second-agent')
    agents.send('first-agent', 'a', page)
    expect(await second.live.send('inbox', {})).toMatchObject({ result: { items: [] } })
    expect(await first.live.send('inbox', {})).toMatchObject({ result: { items: [{ title: 'A page' }] } })
  })

  it('refuses an agent with no access to the space, a stranger, a stopped agent and a paused server', async () => {
    await pair('claude-code')
    expect(agents.send('claude-code', 'other-space', page)).toBe(false)
    expect(agents.send('stranger', 'a', page)).toBe(false)
    agents.setClientStopped('claude-code', true)
    expect(agents.send('claude-code', 'a', page)).toBe(false)
    agents.setClientStopped('claude-code', false)
    agents.setPaused(true)
    expect(agents.send('claude-code', 'a', page)).toBe(false)
    agents.setPaused(false)
    expect(agents.agents()[0]).toMatchObject({ inbox: 0 })
  })

  it('forgets the items when the client is revoked', async () => {
    await pair('claude-code')
    agents.send('claude-code', 'a', page)
    const admin = await Peer.open(path)
    await admin.send('revoke', { client: 'claude-code' })
    admin.close()
    const { live } = await pair('claude-code')
    expect(await live.send('inbox', {})).toMatchObject({ ok: true, result: { items: [] } })
  })

  it('rejects arguments, because the tool takes none', async () => {
    const { live } = await pair('claude-code')
    expect((await live.send('inbox', { client: 'other' })).ok).toBe(false)
  })
})

describe('stopping one agent', () => {
  it('cuts that agent, refuses its key, and leaves the others alone', async () => {
    const first = await pair('first-agent')
    const second = await pair('second-agent')
    agents.setClientStopped('first-agent', true)
    await tick()
    expect(first.live.closed).toBe(true)
    expect(second.live.closed).toBe(false)

    const again = await Peer.open(path)
    expect(await again.send('hello', { client: 'first-agent', key: first.key })).toMatchObject({
      ok: false,
      error: expect.stringContaining('stopped')
    })
    agents.setClientStopped('first-agent', false)
    const resumed = await Peer.open(path)
    expect((await resumed.send('hello', { client: 'first-agent', key: first.key })).ok).toBe(true)
    again.close()
    resumed.close()
  })

  it('lists every agent with access, whether it is connected and whether it is stopped', async () => {
    const first = await pair('first-agent')
    await pair('second-agent')
    first.live.close()
    agents.setClientStopped('second-agent', true)
    await tick()
    const list = Object.fromEntries(agents.agents().map((a) => [a.client, a]))
    expect(list['first-agent']).toMatchObject({ connected: false, stopped: false })
    expect(list['second-agent']).toMatchObject({ connected: false, stopped: true })
  })
})

describe('kill switch', () => {
  it('cuts every live client and refuses a valid key until resumed', async () => {
    const first = await pair('first-agent')
    const second = await pair('second-agent')
    agents.setPaused(true)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(first.live.closed).toBe(true)
    expect(second.live.closed).toBe(true)

    const again = await Peer.open(path)
    const refused = await again.send('hello', { client: 'first-agent', key: first.key })
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining('stopped') })

    agents.setPaused(false)
    const resumed = await Peer.open(path)
    expect((await resumed.send('hello', { client: 'first-agent', key: first.key })).ok).toBe(true)
    again.close()
    resumed.close()
  })

  it('refuses a new pairing while stopped', async () => {
    agents.setPaused(true)
    const asker = await Peer.open(path)
    const response = await asker.send('connect', { client: 'late-agent', from: { cwd: '/x', parent: 'test' } })
    expect(response.ok).toBe(false)
    asker.close()
  })

  it('still lets a revoke through while stopped', async () => {
    const { key } = await pair('claude-code')
    agents.setPaused(true)
    const admin = await Peer.open(path)
    expect(await admin.send('revoke', { client: 'claude-code' })).toMatchObject({ ok: true, result: { revoked: true } })
    agents.setPaused(false)
    const again = await Peer.open(path)
    expect((await again.send('hello', { client: 'claude-code', key })).ok).toBe(false)
    admin.close()
    again.close()
  })
})

describe('revoke', () => {
  it('rejects the old key and cuts the live connection of that client', async () => {
    const { key, live } = await pair('claude-code')
    const admin = await Peer.open(path)
    const response = await admin.send('revoke', { client: 'claude-code' })
    expect(response).toMatchObject({ ok: true, result: { revoked: true } })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(live.closed).toBe(true)
    const again = await Peer.open(path)
    expect((await again.send('hello', { client: 'claude-code', key })).ok).toBe(false)
    expect(saves).toBeGreaterThan(1)
    admin.close()
    again.close()
  })

  it('leaves another client connected', async () => {
    const first = await pair('first-agent')
    const second = await pair('second-agent')
    const admin = await Peer.open(path)
    await admin.send('revoke', { client: 'first-agent' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(first.live.closed).toBe(true)
    expect(second.live.closed).toBe(false)
    expect((await second.live.send('list_profiles', {})).ok).toBe(true)
    admin.close()
    second.live.close()
  })

  it('ends access from inside the app: cuts the connection, drops the agent and refuses its key', async () => {
    const { key, live } = await pair('claude-code')
    const other = await pair('other-agent')
    expect(agents.revokeClient('claude-code')).toBe(true)
    await tick()
    expect(live.closed).toBe(true)
    expect(other.live.closed).toBe(false)
    expect(agents.agents().map((a) => a.client)).toEqual(['other-agent'])
    const again = await Peer.open(path)
    expect((await again.send('hello', { client: 'claude-code', key })).ok).toBe(false)
    expect(agents.revokeClient('claude-code')).toBe(false)
    again.close()
  })

  it('says so when the client had no access', async () => {
    const admin = await Peer.open(path)
    expect(await admin.send('revoke', { client: 'nobody' })).toMatchObject({ ok: true, result: { revoked: false } })
    admin.close()
  })
})

describe('recipes', () => {
  const release = {
    name: 'release',
    site: 'a.test',
    steps: [
      { text: 'Open the app', stop: false },
      { text: 'Submit for review', stop: true },
      { text: 'Check status', stop: false }
    ]
  }

  it('answers with an error, and keeps the connection, when a reply is over the line limit', async () => {
    library = { recipes: [], skipped: ['x'.repeat(1_100_000)] }
    const { live } = await pair('claude-code')
    expect(await live.send('recipe_list', {})).toMatchObject({ ok: false, error: expect.stringContaining('too big') })
    expect((await live.send('list_profiles', {})).ok).toBe(true)
  })

  it('lists name, site and step count, and the files that were skipped', async () => {
    library = { recipes: [release], skipped: ['bad.json'] }
    const { live } = await pair('claude-code')
    expect(await live.send('recipe_list', {})).toMatchObject({
      ok: true,
      result: { recipes: [{ name: 'release', site: 'a.test', steps: 3 }], skipped: ['bad.json'] }
    })
  })

  it('gives the numbered steps with their stops, and an error for an unknown name', async () => {
    library = { recipes: [release], skipped: [] }
    const { live } = await pair('claude-code')
    const got = await live.send('recipe_get', { name: 'release' })
    expect(got).toMatchObject({ ok: true, result: { steps: [{ step: 1 }, { step: 2, stop: true }, { step: 3 }] } })
    expect(await live.send('recipe_get', { name: 'nope' })).toMatchObject({ ok: false, error: expect.stringContaining('recipe_list') })
  })

  it('records progress for Home and refuses to jump past a stop', async () => {
    library = { recipes: [release], skipped: [] }
    const { live } = await pair('claude-code')
    expect(await live.send('recipe_step', { name: 'release', step: 3 })).toMatchObject({
      ok: false,
      error: expect.stringContaining('Step 2 is a stop')
    })
    expect(agents.recipeRuns()).toEqual([])
    expect(await live.send('recipe_step', { name: 'release', step: 1 })).toMatchObject({
      ok: true,
      result: { step: 1, total: 3, nextStop: { step: 2 } }
    })
    expect(await live.send('recipe_step', { name: 'release', step: 2 })).toMatchObject({
      ok: true,
      result: { stop: true, instruction: expect.stringContaining('ask_user') }
    })
    expect(agents.recipeRuns()).toMatchObject([{ client: 'claude-code', recipe: 'release', step: 2, stop: true }])
    expect((await live.send('recipe_step', { name: 'release', step: 3 })).ok).toBe(true)
  })

  it('keeps each agent on its own step', async () => {
    library = { recipes: [release], skipped: [] }
    const first = await pair('first-agent')
    const second = await pair('second-agent')
    await first.live.send('recipe_step', { name: 'release', step: 1 })
    expect((await second.live.send('recipe_step', { name: 'release', step: 3 })).ok).toBe(false)
  })

  it('drops the runs when the agent is stopped', async () => {
    library = { recipes: [release], skipped: [] }
    const { live } = await pair('claude-code')
    await live.send('recipe_step', { name: 'release', step: 1 })
    agents.setClientStopped('claude-code', true)
    expect(agents.recipeRuns()).toEqual([])
  })
})

describe('mention', () => {
  const pr = { kind: 'pr', label: 'Fix login', url: 'https://github.com/a/b/pull/1' }

  it('puts the mention on the board in the first granted space', async () => {
    const { live } = await pair('claude-code')
    const links = [{ label: 'Task', url: 'https://tasks.test/1' }]
    expect(await live.send('mention', { ...pr, links })).toMatchObject({ ok: true, result: { profile: 'a' } })
    expect(agents.mentions()).toMatchObject([{ client: 'claude-code', kind: 'pr', label: 'Fix login', profile: 'a', links }])
  })

  it('refuses a space outside the grant, a bad url and unknown fields', async () => {
    const { live } = await pair('claude-code')
    expect((await live.send('mention', { ...pr, profile: 'bank' })).ok).toBe(false)
    expect((await live.send('mention', { ...pr, url: 'javascript:alert(1)' })).ok).toBe(false)
    expect((await live.send('mention', { ...pr, kind: 'video' })).ok).toBe(false)
    expect((await live.send('mention', { ...pr, extra: 1 })).ok).toBe(false)
    expect(agents.mentions()).toEqual([])
  })

  it('forgets the mentions of a revoked client', async () => {
    const { live } = await pair('claude-code')
    await live.send('mention', pr)
    const admin = await Peer.open(path)
    await admin.send('revoke', { client: 'claude-code' })
    expect(agents.mentions()).toEqual([])
    admin.close()
  })
})

describe('attached files', () => {
  /** A real file next to the socket, so its path is already a real path. */
  const makeFile = (name: string, content: string | Buffer = 'hello') => {
    const file = join(realpathSync(dir), name)
    writeFileSync(file, content)
    return { path: file, size: statSync(file).size }
  }

  it('shows an agent only the files attached to it, and reads them as text', async () => {
    const first = await pair('first-agent')
    const second = await pair('second-agent')
    expect(agents.attach('first-agent', makeFile('notes.txt', 'line one'))).toMatchObject({ ok: true })
    expect(await first.live.send('attached_files', {})).toMatchObject({
      ok: true,
      result: [{ name: 'notes.txt', size: 8 }]
    })
    expect(await first.live.send('read_attachment', { name: 'notes.txt' })).toMatchObject({
      ok: true,
      result: { name: 'notes.txt', text: 'line one' }
    })
    expect(await second.live.send('attached_files', {})).toMatchObject({ ok: true, result: [] })
    expect(await second.live.send('read_attachment', { name: 'notes.txt' })).toMatchObject({ ok: false })
  })

  it('never reads a path, only a name that was attached', async () => {
    const { live } = await pair('claude-code')
    agents.attach('claude-code', makeFile('a.txt'))
    const other = makeFile('b.txt')
    expect(await live.send('read_attachment', { name: other.path })).toMatchObject({ ok: false })
    expect(await live.send('read_attachment', { name: 'b.txt' })).toMatchObject({ ok: false })
  })

  it('says a binary file is not text', async () => {
    const { live } = await pair('claude-code')
    agents.attach('claude-code', makeFile('data.bin', Buffer.from([1, 0, 2])))
    expect(await live.send('read_attachment', { name: 'data.bin' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('not UTF-8 text')
    })
  })

  it('refuses a client that has no grant, is stopped, or is paused', async () => {
    await pair('claude-code')
    expect(agents.attach('stranger', makeFile('a.txt')).ok).toBe(false)
    agents.setClientStopped('claude-code', true)
    expect(agents.attach('claude-code', makeFile('a.txt')).ok).toBe(false)
    agents.setClientStopped('claude-code', false)
    agents.setPaused(true)
    expect(agents.attach('claude-code', makeFile('a.txt')).ok).toBe(false)
  })

  it('clears the files of a revoked agent only', async () => {
    await pair('first-agent')
    await pair('second-agent')
    agents.attach('first-agent', makeFile('a.txt'))
    agents.attach('second-agent', makeFile('a.txt'))
    const admin = await Peer.open(path)
    await admin.send('revoke', { client: 'first-agent' })
    expect(agents.attached('first-agent')).toEqual([])
    expect(agents.attached('second-agent')).toHaveLength(1)
    admin.close()
  })

  it('clears the files of a stopped agent, and they stay gone after it resumes', async () => {
    await pair('claude-code')
    agents.attach('claude-code', makeFile('a.txt'))
    agents.setClientStopped('claude-code', true)
    expect(agents.attached('claude-code')).toEqual([])
    agents.setClientStopped('claude-code', false)
    expect(agents.attached('claude-code')).toEqual([])
  })

  it('clears every agent when the kill switch is on', async () => {
    await pair('first-agent')
    await pair('second-agent')
    agents.attach('first-agent', makeFile('a.txt'))
    agents.attach('second-agent', makeFile('b.txt'))
    agents.setPaused(true)
    expect(agents.attached('first-agent')).toEqual([])
    expect(agents.attached('second-agent')).toEqual([])
  })
})
