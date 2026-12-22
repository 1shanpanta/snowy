import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Rig, tick } from './test-kit'

let rig: Rig
beforeEach(async () => {
  rig = await new Rig().start()
})
afterEach(() => rig.stop())

describe('close_tab', () => {
  it.each([
    ['of the user', null],
    ['of another agent', 'other-agent']
  ])('leaves a shared tab %s open and shared, and says so', async (_whose, owner) => {
    rig.tabs = [{ id: 'tab', profile: 'a', owner }]
    const live = await rig.agent()
    expect(await live.send('close_tab', { tabId: 'tab' })).toMatchObject({
      result: { closed: false, reason: expect.stringContaining('stays open') }
    })
    expect(rig.tabs).toHaveLength(1)
    expect(rig.agents.sharedWith('tab')).toEqual(['bot'])
  })

  it('closes a tab the agent opened', async () => {
    const live = await rig.agent()
    const opened = await live.send('new_tab', { profile: 'a', url: 'https://a.test/' })
    const { tabId } = (opened as { result: { tabId: string } }).result
    expect(await live.send('close_tab', { tabId })).toMatchObject({ result: { closed: true } })
    expect(rig.agents.sharedWith(tabId)).toEqual([])
  })
})

it('read_page gives the title and address of the page it read, not of the one that was loading', async () => {
  const live = await rig.agent()
  rig.page.outlineDelay = 30
  const read = live.send('read_page', { tabId: 'tab' })
  await tick(10)
  Object.assign(rig.page, { title: 'Loaded', url: 'https://a.test/loaded' })
  expect(await read).toMatchObject({ result: { title: 'Loaded', url: 'https://a.test/loaded' } })
})

it('tells the agent when navigate meets a certificate that is not trusted', async () => {
  const live = await rig.agent()
  const load = (code: string) => {
    rig.page.loadURL = async () => {
      rig.page.emit('did-stop-loading')
      throw Object.assign(new Error(code), { code })
    }
    return live.send('navigate', { tabId: 'tab', url: 'https://app.test/' })
  }
  expect(await load('ERR_CERT_AUTHORITY_INVALID')).toMatchObject({ ok: false, error: expect.stringContaining('certificate is not trusted') })
  expect(await load('ERR_ABORTED')).toMatchObject({ ok: true })
})

describe('mention', () => {
  it('puts a mention without a space in one that still exists', async () => {
    rig.spaces = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]
    const live = await rig.agent()
    rig.spaces = [{ id: 'b', name: 'B' }]
    const made = await live.send('mention', { kind: 'pr', label: 'Fix login', url: 'https://github.com/a/b/pull/1' })
    expect(made).toMatchObject({ ok: true, result: { profile: 'b' } })
  })
})

describe('the step Home shows', () => {
  it('stays on the call that still runs after another call of the agent ends', async () => {
    const live = await rig.agent()
    void live.send('ask_user', { question: 'Deploy?' })
    await tick()
    await live.send('list_tabs')
    expect(rig.agents.agents()[0]?.step).toBe('asking you a question')
  })
})
