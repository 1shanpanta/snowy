import { realpathSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WireResponse } from '../../shared/tools'
import type { RecipeLibrary } from './recipes'
import type { AgentServer, SecretRequest } from './server'
import { Peer, Rig, tick, type FakeField, type FakePage } from './test-kit'

let rig: Rig
let page: FakePage
/** The one field of the page, ref 7. It shows in the outline like any plain text field. */
let field: FakeField
let hasPassword: boolean
let library: RecipeLibrary
let path: string
let agents: AgentServer
let saves: number
/** What the secret card does next, and the requests it was shown. */
let secretReply: () => Promise<string | null>
let secretRequests: SecretRequest[]
let secretGone: AbortSignal | undefined
/** What the user does with a write card, and how many cards opened. */
let writeReply: () => Promise<boolean>
let writeCards: number

beforeEach(async () => {
  secretReply = async () => 'hunter2'
  secretRequests = []
  writeReply = async () => true
  writeCards = 0
  saves = 0
  library = { recipes: [], skipped: [] }
  rig = new Rig()
  rig.tabs = []
  page = rig.page
  page.url = 'https://a.test/login'
  hasPassword = true
  page.executeJavaScript = async () => hasPassword
  field = page.fields.get(7)!
  await rig.start({
    saveGrants: () => saves++,
    confirmWrite: () => {
      writeCards++
      return writeReply()
    },
    askSecret: (request, gone) => {
      secretRequests.push(request)
      secretGone = gone
      return secretReply()
    },
    recipes: () => library
  })
  agents = rig.agents
  path = rig.path
})

afterEach(() => rig.stop())

async function pair(client: string): Promise<{ key: string; live: Peer }> {
  const key = await rig.connect(client)
  return { key, live: await rig.hello(client, key) }
}

/** A tab of the user's own, in profile "a", before any agent may use it. */
const userTab = (id: string) => (rig.tabs = [{ id, profile: 'a', owner: null }])

/** An agent that may use the user's tab `login-tab`. */
async function sharedTab(): Promise<Peer> {
  userTab('login-tab')
  const { live } = await pair('claude-code')
  agents.setShared('claude-code', 'login-tab', true)
  return live
}

/** The user signs in: the form goes and the page moves on. */
function signIn(): void {
  hasPassword = false
  page.url = 'https://a.test/home?token=secret'
  page.emit('did-stop-loading')
}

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
    userTab('mine')
    const { live } = await pair('claude-code')
    expect(await live.send('list_tabs', {})).toMatchObject({ ok: true, result: [] })
    expect(agents.setShared('claude-code', 'mine', true)).toBe(true)
    expect(agents.sharedWith('mine')).toEqual(['claude-code'])
    expect(await live.send('list_tabs', {})).toMatchObject({ ok: true, result: [{ id: 'mine' }] })
  })

  it('refuses a tab that does not exist and an agent with no grant', async () => {
    userTab('mine')
    await pair('claude-code')
    expect(agents.setShared('claude-code', 'gone', true)).toBe(false)
    expect(agents.setShared('stranger', 'mine', true)).toBe(false)
  })
})

describe('wait_for_signin', () => {
  it('shows the agent as waiting, then returns by itself after the user signs in', async () => {
    const live = await sharedTab()
    const waiting = live.send('wait_for_signin', { tabId: 'login-tab' })
    await tick()
    expect(agents.agents()[0]).toMatchObject({ waiting: 'signin', step: 'waiting on you: sign in' })
    signIn()
    // The query of the page address, which can carry a token, never reaches the agent.
    expect(await waiting).toMatchObject({ ok: true, result: { status: 'signed-in', url: 'https://a.test/home' } })
    expect(agents.agents()[0]).toMatchObject({ waiting: null, step: null })
  })

  it('returns at once when the page is not a login wall', async () => {
    const live = await sharedTab()
    hasPassword = false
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

  it('puts the value the user typed into the field and never returns it to the agent', async () => {
    const live = await sharedTab()
    const response = await live.send('request_secret', ask)
    expect(response).toMatchObject({ ok: true, result: { filled: true } })
    expect(field.text).toBe('hunter2')
    expect(JSON.stringify(response)).not.toContain('hunter2')
    expect(secretRequests).toEqual([
      { client: 'claude-code', site: 'a.test', field: 'Field 7', label: 'GitHub token' }
    ])
  })

  it('keeps the value out of read_page, find and the saved action result', async () => {
    const live = await sharedTab()
    field.text = 'visible-before'
    expect(JSON.stringify(await live.send('read_page', { tabId: 'login-tab' }))).toContain('visible-before')

    const filled = await live.send('request_secret', ask)
    const outline = await live.send('read_page', { tabId: 'login-tab' })
    expect(outline).toMatchObject({ ok: true, result: { outline: ['7 textbox Field 7'] } })
    const found = await live.send('find', { tabId: 'login-tab', query: 'field' })
    const status = await live.send('action_status', { actionId: (filled as { actionId: string }).actionId })
    for (const seen of [outline, found, status]) expect(JSON.stringify(seen)).not.toContain('hunter2')
  })

  it('types nothing when the user cancels, and does not ask again at once', async () => {
    const live = await sharedTab()
    secretReply = async () => null
    expect(await live.send('request_secret', ask)).toMatchObject({ ok: true, result: { filled: false } })
    expect(field.text).toBe('')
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
    field.disabled = true
    expect(await live.send('request_secret', ask)).toMatchObject({ ok: false, error: expect.stringContaining('focus') })
    expect(field.text).toBe('')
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
    rig.spaces = [...rig.spaces, { id: 'b', name: 'B' }]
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
    rig.spaces = [...rig.spaces, { id: 'b', name: 'B' }]
    expect(agents.addProfile('claude-code', 'nope')).toBe(false)
    expect(agents.addProfile('stranger', 'b')).toBe(false)
    expect(agents.agents()[0]?.profiles).toEqual(['a'])
  })

  it('leaves another agent without the space', async () => {
    await pair('first-agent')
    const second = await pair('second-agent')
    rig.spaces = [...rig.spaces, { id: 'b', name: 'B' }]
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
    await tick()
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
    await tick()
    expect(live.closed).toBe(true)
    const again = await Peer.open(path)
    expect((await again.send('hello', { client: 'claude-code', key })).ok).toBe(false)
    expect(saves).toBeGreaterThan(1)
    admin.close()
    again.close()
  })

  it('ends access from inside the app: cuts the connection, drops the agent and refuses its key', async () => {
    const { key, live } = await pair('claude-code')
    const other = await pair('other-agent')
    expect(agents.revokeClient('claude-code')).toBe(true)
    await tick()
    expect(live.closed).toBe(true)
    expect(other.live.closed).toBe(false)
    expect((await other.live.send('list_profiles', {})).ok).toBe(true)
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
    const file = join(realpathSync(rig.dir), name)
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

describe('taking over a tab', () => {
  const TAKEN = 'The user took over this tab. Nothing was done. Call request_human with only this tabId to wait until they hand it back.'
  const refused = { ok: false, error: TAKEN }
  const click = (live: Peer, tabId = 'one') => live.send('click', { tabId, ref: 7 })
  const help = (live: Peer, extra: object = {}, tabId = 'one') => live.send('request_human', { tabId, ...extra })
  const card = () => agents.questions()[0]!
  const choose = (text: string, id = card().id) => agents.answer(id, { kind: 'choice', text })

  /** An agent that may use the user's tabs `one` and `two`. */
  async function twoTabs(client = 'claude-code'): Promise<Peer> {
    rig.tabs = ['one', 'two'].map((id) => ({ id, profile: 'a', owner: null }))
    hasPassword = false
    const { live } = await pair(client)
    agents.setShared(client, 'one', true)
    agents.setShared(client, 'two', true)
    return live
  }

  it.each([
    ['ask_user', { question: 'Go?' }],
    ['request_human', { tabId: 'one', instructions: 'Pay' }],
    ['wait_for_signin', { tabId: 'one' }]
  ])('works only while a call acts, and not while %s waits', async (tool, args) => {
    const live = await twoTabs()
    hasPassword = true
    const working = () => agents.agents()[0]!.working
    page.outlineDelay = 60
    const reading = live.send('read_page', { tabId: 'two' })
    // The wait comes last, so it is the step that Home shows.
    void live.send(tool, args)
    await tick()
    expect([agents.agents()[0]!.step, working()]).toEqual([expect.stringMatching(/you/), true])
    await reading
    expect([agents.agents()[0]!.step, working()]).toEqual([expect.stringMatching(/you/), false])
  })

  it('refuses reads and writes on that tab only, with no card and no input', async () => {
    const live = await twoTabs()
    expect(agents.setTaken('one', true)).toBe(true)
    for (const tool of ['read_page', 'screenshot', 'console_log', 'wait_for_signin', 'close_tab']) {
      expect(await live.send(tool, { tabId: 'one' })).toMatchObject(refused)
    }
    expect(await click(live)).toMatchObject(refused)
    expect([writeCards, page.writes]).toEqual([0, []])
    expect(await live.send('read_page', { tabId: 'two' })).toMatchObject({ ok: true })
    agents.setTaken('one', false)
    expect(await live.send('read_page', { tabId: 'one' })).toMatchObject({ ok: true })
  })

  it('gives the usual refusal for a tab the agent may not use', async () => {
    await twoTabs()
    agents.setTaken('one', true)
    const { live } = await pair('codex')
    const response = await live.send('read_page', { tabId: 'one' })
    expect(response).toMatchObject({ ok: false, error: expect.stringContaining('not available') })
  })

  it('takes nothing when no agent can use the tab', async () => {
    userTab('mine')
    await pair('claude-code')
    expect(agents.setTaken('mine', true)).toBe(false)
    expect(agents.isTaken('mine')).toBe(false)
  })

  it('does not run a click whose card was open, even after a hand back', async () => {
    const live = await twoTabs()
    let allow!: (yes: boolean) => void
    writeReply = () => new Promise((resolve) => (allow = resolve))
    const clicked = click(live)
    await tick()
    agents.setTaken('one', true)
    agents.setTaken('one', false)
    allow(true)
    expect(await clicked).toMatchObject(refused)
    expect(page.writes).toEqual([])
  })

  it('opens no card for a tab taken while its element is read, and the next tab asks for itself', async () => {
    const live = await twoTabs()
    page.outlineDelay = 100
    const first = click(live, 'one')
    const second = click(live, 'two')
    await tick(30)
    agents.setTaken('one', true)
    expect(await first).toMatchObject(refused)
    expect(await second).toMatchObject({ ok: true })
    expect(writeCards).toBe(1)
  })

  it('hides the address and title of the tab in list_tabs', async () => {
    const live = await twoTabs()
    agents.setTaken('one', true)
    expect(await live.send('list_tabs', {})).toMatchObject({
      result: [
        { id: 'one', url: '', title: '' },
        { id: 'two', url: page.url, title: 'two' }
      ]
    })
  })

  it('gives no page data to a read that runs while the user takes over, even for a moment', async () => {
    const live = await twoTabs()
    page.outlineDelay = 100
    const read = live.send('read_page', { tabId: 'one' })
    await tick(30)
    agents.setTaken('one', true)
    agents.setTaken('one', false)
    expect(await read).toEqual({ id: expect.any(Number), ...refused })
  })

  it('saves no picture when the user takes over while it is taken', async () => {
    const live = await twoTabs()
    const send = page.debugger.sendCommand
    page.debugger.sendCommand = async (method, params) => {
      if (method === 'Page.captureScreenshot') agents.setTaken('one', true)
      return send(method, params)
    }
    expect(await live.send('screenshot', { tabId: 'one', save: 'card' })).toMatchObject(refused)
    expect(rig.saved).toEqual([])
  })

  it('hides the page of a write that ran while the user took over', async () => {
    const live = await twoTabs()
    const send = page.debugger.sendCommand
    page.debugger.sendCommand = async (method, params) => {
      if (method === 'Input.insertText') agents.setTaken('one', true)
      return send(method, params)
    }
    const typed = await live.send('type', { tabId: 'one', ref: 7, text: 'hi' })
    const hidden = { hidden: 'The user took over this tab, so its page is not shown. The action ran.' }
    expect(typed).toMatchObject({ ok: true, result: hidden })
    const { actionId } = typed as { actionId: string }
    expect(await live.send('action_status', { actionId })).toMatchObject({ result: { result: hidden } })
    expect(await live.send('action_status', {})).toMatchObject({ result: { writes: [{ state: 'done', result: hidden }] } })
  })

  it('says that a navigate ran, and keeps the reply of a cancelled secret', async () => {
    const live = await twoTabs()
    const load = page.loadURL
    page.loadURL = async (url: string) => {
      agents.setTaken('one', true)
      return load(url)
    }
    expect(await live.send('navigate', { tabId: 'one', url: 'https://b.test/' })).toMatchObject({ result: { hidden: expect.stringContaining('ran') } })
    agents.setTaken('one', false)
    secretReply = async () => {
      agents.setTaken('one', true)
      return null
    }
    expect(await live.send('request_secret', { tabId: 'one', ref: 7, label: 'key' })).toMatchObject({ result: { filled: false } })
  })

  it('refuses it for every agent on a shared tab, and keeps their connections and grants', async () => {
    const one = await twoTabs()
    const { live: two } = await pair('codex')
    agents.setShared('codex', 'one', true)
    agents.setTaken('one', true)
    expect(agents.activeClients('one')).toEqual([])
    expect(await click(one)).toMatchObject(refused)
    expect(await click(two)).toMatchObject(refused)
    agents.setTaken('one', false)
    expect(await click(two)).toMatchObject({ ok: true })
  })

  it('ends a sign-in wait with no script in the taken tab', async () => {
    const live = await twoTabs()
    hasPassword = true
    let scripts = 0
    page.executeJavaScript = async () => {
      scripts++
      return true
    }
    const waited = live.send('wait_for_signin', { tabId: 'one' })
    await tick()
    agents.setTaken('one', true)
    page.emit('did-stop-loading')
    expect(await waited).toMatchObject(refused)
    expect(scripts).toBe(1)
  })

  it('stays when the agent is stopped, and the user can still hand it back', async () => {
    await twoTabs()
    agents.setTaken('one', true)
    agents.setClientStopped('claude-code', true)
    expect(agents.isTaken('one')).toBe(true)
    expect(agents.setTaken('one', false)).toBe(true)
    expect(agents.isTaken('one')).toBe(false)
  })

  it('asks for help with a card, and Done hands a taken tab back', async () => {
    const live = await twoTabs()
    const asked = help(live, { instructions: 'Solve the CAPTCHA' })
    await tick()
    expect(card()).toMatchObject({ client: 'claude-code', text: 'Solve the CAPTCHA', options: ['Done', 'Decline'], tabId: 'one' })
    expect(agents.answer(card().id, { kind: 'typed', text: 'Done' })).toBe(false)
    agents.setTaken('one', true)
    expect(choose('Done')).toBe(true)
    expect(await asked).toMatchObject({ ok: true, result: { status: 'completed' } })
    expect(agents.isTaken('one')).toBe(false)
  })

  it('says declined after Decline', async () => {
    const live = await twoTabs()
    const asked = help(live, { instructions: 'Pay' })
    await tick()
    choose('Decline')
    expect(await asked).toMatchObject({ result: { status: 'declined' } })
  })

  it('completes on a hand back, with and without instructions', async () => {
    const live = await twoTabs()
    const asked = help(live, { instructions: 'Pick one' })
    await tick()
    agents.setTaken('one', true)
    const waiting = help(live)
    await tick()
    agents.setTaken('one', false)
    expect(await asked).toMatchObject({ result: { status: 'completed' } })
    expect(await waiting).toMatchObject({ result: { status: 'completed' } })
    expect(agents.questions()).toEqual([])
  })

  it('completes at once with only a tab the user does not have', async () => {
    const live = await twoTabs()
    expect(await help(live)).toMatchObject({ result: { status: 'completed' } })
    expect(agents.questions()).toEqual([])
  })

  it('times out, and the user keeps the tab', async () => {
    const live = await twoTabs()
    agents.setTaken('one', true)
    const [asked, waiting] = await Promise.all([help(live, { instructions: 'Pay', timeout: 1 }), help(live, { timeout: 1 })])
    expect(asked).toMatchObject({ result: { status: 'timed_out' } })
    expect(waiting).toMatchObject({ result: { status: 'timed_out' } })
    expect(agents.isTaken('one')).toBe(true)
  })

  it.each([
    ['with instructions', { instructions: 'Pay' }],
    ['with only the tab', {}]
  ])('says the tab is gone when it closes, %s', async (_name, extra) => {
    const live = await twoTabs()
    agents.setTaken('one', true)
    const asked = help(live, extra)
    await tick()
    rig.tabs = rig.tabs.filter((tab) => tab.id !== 'one')
    agents.tabClosed('one')
    expect(await asked).toMatchObject({ ok: false, error: 'That tab no longer exists.' })
    expect([agents.questions(), agents.isTaken('one')]).toEqual([[], false])
  })

  it('drops the card when the agent goes, and the user keeps the tab', async () => {
    const live = await twoTabs()
    agents.setTaken('one', true)
    void help(live, { instructions: 'Pay' })
    await tick()
    live.close()
    await tick()
    expect([agents.questions(), agents.isTaken('one')]).toEqual([[], true])
  })

  it('answers one card at a time, and hands back after the last one', async () => {
    const live = await twoTabs()
    const first = help(live, { instructions: 'One' })
    const second = help(live, { instructions: 'Two' })
    await tick()
    agents.setTaken('one', true)
    choose('Done')
    expect(await first).toMatchObject({ result: { status: 'completed' } })
    expect([agents.questions().length, agents.isTaken('one')]).toEqual([1, true])
    choose('Decline')
    expect(await second).toMatchObject({ result: { status: 'declined' } })
    expect(agents.isTaken('one')).toBe(false)
  })

  it('drops the card when the user stops sharing the tab', async () => {
    const live = await twoTabs()
    const asked = help(live, { instructions: 'Pay' })
    await tick()
    agents.setShared('claude-code', 'one', false)
    expect(await asked).toMatchObject({ ok: false, error: 'The user ended the access.' })
    expect(agents.questions()).toEqual([])
  })

  it('gives no reply the name and password of the address', async () => {
    const live = await twoTabs()
    page.url = 'https://ada:fake-pass@a.test/form'
    const replies = []
    for (const tool of ['read_page', 'get_page_text', 'screenshot', 'wait_for_signin']) {
      replies.push(await live.send(tool, { tabId: 'one' }))
    }
    replies.push(await live.send('find', { tabId: 'one', query: 'Field' }))
    replies.push(await live.send('click', { tabId: 'one', ref: 7 }))
    replies.push(await live.send('navigate', { tabId: 'one', url: 'https://ada:fake-pass@a.test/next' }))
    expect(replies.filter((reply) => !reply.ok)).toEqual([])
    expect(JSON.stringify(replies)).not.toContain('fake-pass')
  })

  it('logs nothing of the page for the agent while the user has the tab', async () => {
    const live = await twoTabs()
    rig.logs.watch(page.wc, () => agents.activeClients('one'))
    agents.setTaken('one', true)
    page.emit('console-message', { level: 'info', message: 'private', sourceId: '', lineNumber: 1 })
    page.emit('did-navigate', {}, 'https://a.test/paid')
    agents.setTaken('one', false)
    expect(await live.send('console_log', { tabId: 'one' })).toMatchObject({ result: { entries: [] } })
  })
})
