import { mkdtempSync, rmSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { lineSplitter } from '../../shared/socket'
import type { WireResponse } from '../../shared/tools'
import { GrantStore } from './grants'
import type { RecipeLibrary } from './recipes'
import { startAgentServer, type AgentServer } from './server'
import type { Host } from './tools'

/** Ids of tabs that exist in the fake browser. Each is in profile "a". */
let existing: string[] = []
let library: RecipeLibrary = { recipes: [], skipped: [] }
const tabIn = (id: string, profile = 'a') => ({ id, profile, title: id, url: 'https://a.test/', owner: null, sleeping: false })
const host = {
  profiles: () => [{ id: 'a', name: 'A' }],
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
  library = { recipes: [], skipped: [] }
  const server = await startAgentServer(
    {
      host,
      grants: new GrantStore(),
      saveGrants: () => saves++,
      confirmConnect: async () => true,
      confirmWrite: async () => true,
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
