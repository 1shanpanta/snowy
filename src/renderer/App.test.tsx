import { beforeEach, describe, expect, it, vi } from 'vitest'
import { byClass, event, findAll, mount, propsOf, type FakeNode } from './test-dom'
import type { AppState, Tab } from '../shared/types'

const tab = (patch: Partial<Tab>): Tab => ({
  id: 't1', profileId: 'personal', groupId: 'personal-main', url: 'https://example.com/', title: 'Tab', favicon: null,
  sleeping: false, owner: null, audible: false, muted: false, source: null, ...patch
})
const appState = (patch: Partial<AppState>): AppState => ({
  profiles: [{ id: 'personal', name: 'Personal' }], groups: [{ id: 'personal-main', profileId: 'personal', name: 'Main' }],
  tabs: [tab({})], activeTabId: 't1', closedCount: {}, agentsStopped: false, update: null, home: false, inspect: { phase: 'off' },
  devices: false, agents: [], questions: [], toast: null, mentions: [], recipeRuns: [], recording: null, ...patch
})

const navigate = vi.fn()

/** `state.ts` keeps the last state in the module, so each test loads the app fresh. */
async function openApp(state: AppState) {
  vi.resetModules()
  const none = () => () => undefined
  Object.assign(window, {
    snowy: { getState: async () => state, onState: none, onNotice: none, navigate },
    snowyDevices: {
      list: async () => ({ devices: [], problems: [] }), watch: async () => null, onFrame: none, onFailure: none
    }
  })
  const { default: App } = await import('./App')
  return mount(<App />)
}
const addressForm = (root: FakeNode) => byClass(root, 'address')[0]!
const addressInput = (root: FakeNode) => findAll(addressForm(root), (n) => n.nodeName === 'INPUT')[0]!

beforeEach(() => vi.clearAllMocks())

describe('address bar', () => {
  it('Enter on the shown address of a local file loads that file again', async () => {
    const url = 'file:///tmp/notes/plan%20%231.html'
    const page = await openApp(appState({ tabs: [tab({ url })] }))
    expect(propsOf(addressInput(page.container)).value).toBe('/tmp/notes/plan #1.html')
    await page.act(() => propsOf(addressForm(page.container)).onSubmit(event()))
    expect(navigate).toHaveBeenCalledWith('t1', url)
  })
})
