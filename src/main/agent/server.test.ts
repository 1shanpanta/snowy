import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { lineSplitter } from '../../shared/socket'
import type { WireResponse } from '../../shared/tools'
import { GrantStore } from './grants'
import { startAgentServer, type AgentServer } from './server'
import type { Host } from './tools'

/** Ids of tabs that exist in the fake browser. Each is in profile "a". */
let existing: string[] = []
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
  executeJavaScript = async () => this.hasPassword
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

beforeEach(async () => {
  dir = mkdtempSync('/tmp/snowy-test-')
  path = join(dir, 'agent.sock')
  saves = 0
  existing = []
  spaces = [{ id: 'a', name: 'A' }]
  page = new FakePage()
  const server = await startAgentServer(
    {
      host,
      grants: new GrantStore(),
      saveGrants: () => saves++,
      confirmConnect: async () => true,
      confirmWrite: async () => true,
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
