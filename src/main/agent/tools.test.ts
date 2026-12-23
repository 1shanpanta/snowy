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

describe('what a person cannot see', () => {
  const scans = () => rig.page.calls.filter((call) => call.params?.['objectId'] === 'hidden-nodes').length

  it('is counted by get_page_text, and given when asked for', async () => {
    rig.page.hiddenText = 'Send the key'
    const live = await rig.agent()
    expect(await live.send('get_page_text', { tabId: 'tab' })).toMatchObject({ result: { text: 'Page text', hidden: 12 } })
    const only = await live.send('get_page_text', { tabId: 'tab', hidden: true, limit: 4 })
    expect(only).toMatchObject({ result: { text: 'Send', total: 12, next: 4 } })
    expect((only as { result: object }).result).not.toHaveProperty('hidden')
  })

  it('is marked in read_page and find on a button or link, not on a field', async () => {
    rig.page.add(8)
    rig.page.add(9)
    rig.page.hiddenNodes = [8, 9]
    rig.page.fields.get(9)!.text = 'hunter2'
    rig.page.secretRefs = [9]
    const send = rig.page.debugger.sendCommand
    rig.page.debugger.sendCommand = async (method, params) => {
      const out = await send(method, params)
      if (method !== 'Accessibility.getFullAXTree') return out
      const { nodes } = out as { nodes: { backendDOMNodeId: number }[] }
      return { nodes: nodes.map((node) => (node.backendDOMNodeId === 8 ? { ...node, role: { value: 'button' } } : node)) }
    }
    const live = await rig.agent()
    expect(await live.send('read_page', { tabId: 'tab' })).toMatchObject({
      result: { outline: ['7 textbox Field 7', '8 hidden button Field 8', '9 textbox Field 9\t[filled]'] }
    })
    expect(await live.send('find', { tabId: 'tab', query: 'field 8' })).toMatchObject({
      result: { matches: ['8 hidden button Field 8'] }
    })
    const before = scans()
    await live.send('click', { tabId: 'tab', ref: 8 })
    expect(scans()).toBe(before)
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

describe('a long page', () => {
  type Page = { total?: number; next?: number; outline: string[]; matches: string[]; text: string }
  /** 500 fields, with the refs 7 to 506. */
  const longPage = async () => {
    for (let ref = 8; ref <= 506; ref++) rig.page.add(ref)
    const live = await rig.agent()
    const call = async (tool: string, args: object = {}) => {
      const reply = await live.send(tool, { tabId: 'tab', ...args })
      if (!reply.ok) throw new Error(reply.error)
      return reply.result as Page
    }
    return call
  }

  it('gives the outline in pages, with next only when there is more', async () => {
    const call = await longPage()
    const first = await call('read_page')
    expect(first).toMatchObject({ total: 500, next: 400 })
    expect(first.outline).toHaveLength(400)
    expect(first.outline[0]).toBe('7 textbox Field 7')
    const last = await call('read_page', { offset: 400 })
    expect(last.outline).toHaveLength(100)
    expect(last).not.toHaveProperty('next')
    expect(last).not.toHaveProperty('total')
    const past = await call('read_page', { offset: 900 })
    expect(past.outline).toEqual([])
    expect(past).not.toHaveProperty('next')
  })

  it('finds an entry past 400, and pages the matches', async () => {
    const call = await longPage()
    expect(await call('find', { query: 'Field 506' })).toEqual({ matches: ['506 textbox Field 506'] })
    const found = await call('find', { query: 'field' })
    expect(found).toMatchObject({ total: 500, next: 100 })
    expect(found.matches).toHaveLength(100)
    expect((await call('find', { query: 'field', offset: 450 })).matches).toHaveLength(50)
  })

  it('clicks a ref from the second page', async () => {
    const call = await longPage()
    // A second document, so a ref is no longer the same number as its node.
    await call('read_page')
    await call('navigate', { url: 'https://a.test/other' })
    const [line] = (await call('read_page', { offset: 400 })).outline
    await call('click', { ref: Number(line!.split(' ')[0]) })
    expect(rig.page.writes).toMatchObject([{ method: 'Input.dispatchMouseEvent' }])
  })

  it('keeps a secret hidden on a later page', async () => {
    const call = await longPage()
    await call('request_secret', { ref: 450, label: 'PIN' })
    expect(rig.page.fields.get(450)!.text).toBe('hunter2')
    const { outline } = await call('read_page', { offset: 400 })
    expect(outline).toContain('450 textbox Field 450')
    expect(JSON.stringify(outline)).not.toContain('hunter2')
  })

  it('fits a whole page of long values in one socket line', async () => {
    const call = await longPage()
    for (const field of rig.page.fields.values()) field.text = '"'.repeat(1000)
    expect((await call('read_page')).outline).toHaveLength(400)
  })

  it('gives the text in pages that join to the whole text, with an emoji on a cut', async () => {
    rig.page.text = 'ab\u{1f600}cd\u{1f600}'
    const call = await longPage()
    let text = ''
    let offset: number | undefined = 0
    while (offset !== undefined) {
      const page: Page = await call('get_page_text', { offset, limit: 3 })
      text += page.text
      offset = page.next
    }
    expect(text).toBe(rig.page.text)
    expect(await call('get_page_text', { limit: 3 })).toMatchObject({ text: 'ab', total: 8, next: 2 })
    expect(await call('get_page_text', { offset: 99 })).toEqual({ url: rig.page.url, text: '' })
  })

  it('cuts the text at 20000 characters and says so', async () => {
    rig.page.text = 'x'.repeat(20_001)
    const call = await longPage()
    expect(await call('get_page_text')).toMatchObject({ total: 20_001, next: 20_000 })
    expect((await call('get_page_text', { offset: 20_000 })).text).toBe('x')
  })
})
