import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentInfo } from '../shared/types'

type MenuItem = { label: string; click: () => void }
const menus: MenuItem[][] = []

vi.mock('electron', () => ({
  Menu: {
    buildFromTemplate: (items: MenuItem[]) => {
      menus.push(items)
      return { popup: () => undefined }
    }
  }
}))

const { sendToAgent } = await import('./send')

const agent = (client: string, profiles: string[], stopped = false): AgentInfo => ({
  client,
  working: false,
  profiles,
  connected: true,
  sessions: 1,
  step: null,
  tabs: 0,
  lastAt: 0,
  stopped,
  waiting: null,
  inbox: 0
})

const item = { kind: 'tab' as const, url: 'https://a.test/', title: 'A' }
const win = {} as never

function setup(agents: AgentInfo[], accepts = true) {
  const sent: string[] = []
  const server = {
    agents: () => agents,
    send: (client: string) => {
      if (accepts) sent.push(client)
      return accepts
    }
  }
  const notices: string[] = []
  const onSent = vi.fn()
  return { server, sent, notices, onSent, opts: { notify: (text: string) => notices.push(text), onSent } }
}

beforeEach(() => {
  menus.length = 0
})

describe('sendToAgent', () => {
  it('says so when no agent has access to the space', () => {
    const t = setup([agent('a', ['home'])])
    sendToAgent(win, t.server, 'work', item, t.opts)
    expect(t.sent).toEqual([])
    expect(t.notices).toEqual(['No agent has access to this space'])
    expect(t.onSent).not.toHaveBeenCalled()
  })

  it('sends at once when exactly one agent has access, and does not show a menu', () => {
    const t = setup([agent('a', ['work']), agent('b', ['home'])])
    sendToAgent(win, t.server, 'work', item, { ...t.opts, detail: ' (selection not read)' })
    expect(t.sent).toEqual(['a'])
    expect(menus).toEqual([])
    expect(t.notices).toEqual(['Sent to a (selection not read)'])
    expect(t.onSent).toHaveBeenCalledTimes(1)
  })

  it('asks which agent when several have access, and sends only to the one picked', () => {
    const t = setup([agent('a', ['work']), agent('b', ['work']), agent('c', ['home'])])
    sendToAgent(win, t.server, 'work', item, t.opts)
    expect(t.sent).toEqual([])
    expect(menus[0]?.map((entry) => entry.label)).toEqual(['Send to a', 'Send to b'])
    menus[0]?.[1]?.click()
    expect(t.sent).toEqual(['b'])
    expect(t.onSent).toHaveBeenCalledTimes(1)
  })

  it('does not count a stopped agent', () => {
    const t = setup([agent('a', ['work'], true)])
    sendToAgent(win, t.server, 'work', item, t.opts)
    expect(t.notices).toEqual(['No agent has access to this space'])
  })

  it('reports a refusal and keeps the item pending', () => {
    const t = setup([agent('a', ['work'])], false)
    sendToAgent(win, t.server, 'work', item, t.opts)
    expect(t.notices).toEqual(['a cannot receive it now'])
    expect(t.onSent).not.toHaveBeenCalled()
  })
})
