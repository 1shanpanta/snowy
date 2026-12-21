/* eslint-disable @typescript-eslint/no-explicit-any */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppState } from '../shared/types'
import type { ServerDeps } from './agent/server'
import { resetFake, type FakeElectron } from './fake-electron'

/** Runs the real main process on a fake Electron, with a stand-in for the agent server. */
const fake = vi.hoisted(() => ({}) as FakeElectron)
const server = vi.hoisted(() => ({
  deps: null as any,
  agents: [] as any[],
  mentions: [] as any[],
  /** Tab id to the agents that may use it. */
  shared: new Map<string, string[]>()
}))

vi.mock('electron', async () => (await import('./fake-electron')).fakeElectron(fake))
vi.mock('./devices/ipc', () => ({ startDevices: () => ({ stop: () => undefined }) }))
vi.mock('./local', () => ({
  lookupLocal: async (port: number) => {
    if (port !== 3000) throw new Error('Command failed: /usr/sbin/lsof')
    return { repo: 'shop', branch: 'main' }
  }
}))
vi.mock('./agent/server', () => ({
  startAgentServer: async (deps: ServerDeps) => {
    server.deps = deps
    return {
      agents: () => server.agents,
      questions: () => [],
      mentions: () => server.mentions,
      recipeRuns: () => [],
      sharedWith: (tabId: string) => server.shared.get(tabId) ?? [],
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

/** Starts the app on what is in the data folder. Call it again for a restart. */
async function start(): Promise<void> {
  if (fake.windows.length) {
    fake.app.emit('before-quit', { preventDefault: () => undefined })
    resetFake(fake, dir)
  }
  vi.resetModules()
  await import('./index')
  await settle()
  main().webContents.emit('did-finish-load')
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] })
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'snowy-main-')))
  resetFake(fake, dir)
  Object.assign(server, { deps: null, agents: [], mentions: [], shared: new Map() })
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

  it('gives the tab of an agent nothing that needs a question', async () => {
    await userPage()
    host().newTab('personal', B, 'bot')
    const page = viewOn(B).webContents
    expect(await request(page, 'media', { mediaTypes: ['video'] })).toBe(false)
    expect(await request(page, 'openExternal', { externalURL: 'mailto:x@a.com' })).toBe(false)
    expect(page.session.check(page, 'notifications', B, {})).toBe(false)
    expect(fake.boxes).toEqual([])
  })
})
