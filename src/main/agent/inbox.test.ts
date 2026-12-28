import { describe, expect, it } from 'vitest'
import type { AgentInfo } from '../../shared/types'
import { Inbox, INBOX_LIMIT, cleanItem, eligibleAgents } from './inbox'

const tab = (n: number) => ({ kind: 'tab' as const, url: `https://a.test/${n}`, title: `Page ${n}` })

describe('Inbox', () => {
  it('gives an agent its items once, in order', () => {
    const inbox = new Inbox()
    inbox.push('a', tab(1), 1)
    inbox.push('a', tab(2), 2)
    expect(inbox.take('a').map((item) => item.title)).toEqual(['Page 1', 'Page 2'])
    expect(inbox.take('a')).toEqual([])
  })

  it('keeps items apart per client', () => {
    const inbox = new Inbox()
    inbox.push('a', tab(1))
    expect(inbox.take('b')).toEqual([])
    expect(inbox.count('a')).toBe(1)
  })

  it('keeps only the newest items past the limit', () => {
    const inbox = new Inbox()
    for (let n = 0; n < INBOX_LIMIT + 3; n++) inbox.push('a', tab(n))
    const items = inbox.take('a')
    expect(items).toHaveLength(INBOX_LIMIT)
    expect(items[0]?.title).toBe('Page 3')
  })

  it('forgets a dropped client', () => {
    const inbox = new Inbox()
    inbox.push('a', tab(1))
    inbox.drop('a')
    expect(inbox.count('a')).toBe(0)
  })
})

describe('cleanItem', () => {
  it('leaves out a selector that is too long, because a cut one points elsewhere', () => {
    const selector = 'div > '.repeat(200) + 'button'
    expect(cleanItem({ ...tab(1), selector }, 0).selector).toBeUndefined()
  })

  it('takes the name and password out of the address', () => {
    expect(cleanItem({ ...tab(1), url: 'http://ada:fake-pass@a.test/x' }, 0).url).toBe('http://a.test/x')
  })

  it('does not split an emoji when it cuts a selection', () => {
    const item = cleanItem({ ...tab(1), selection: 'a'.repeat(3999) + '😀' }, 0)
    expect(item.selection).toBe('a'.repeat(3999))
  })

  it('cuts long text and removes control characters from one-line fields', () => {
    const item = cleanItem(
      { kind: 'element', url: 'https://a.test/', title: 'T\n'.repeat(300), note: 'x'.repeat(900), selector: 'div' },
      7
    )
    expect(item.title.length).toBeLessThanOrEqual(200)
    expect(item.title).not.toContain('\n')
    expect(item.note).toHaveLength(500)
    expect(item.sentAt).toBe(7)
  })

  it('keeps a multi-line selection but cuts it', () => {
    const item = cleanItem({ kind: 'tab', url: 'u', title: 't', selection: 'a\nb'.repeat(3000) }, 1)
    expect(item.selection).toContain('\n')
    expect(item.selection?.length).toBe(4000)
  })

  it('leaves out empty optional fields', () => {
    const item = cleanItem({ kind: 'tab', url: 'u', title: 't', selection: '   ', note: ' ' }, 1)
    expect(item).not.toHaveProperty('selection')
    expect(item).not.toHaveProperty('note')
  })

  it('rounds the viewport and carries only the known fields', () => {
    const item = cleanItem(
      { kind: 'element', url: 'u', title: 't', viewport: { width: 1280.4, height: 800.6 }, image: 'AAAA' } as never,
      1
    )
    expect(item.viewport).toEqual({ width: 1280, height: 801 })
    expect(item).not.toHaveProperty('image')
  })
})

describe('eligibleAgents', () => {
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

  it('lists only agents with access to the space', () => {
    const agents = [agent('a', ['work']), agent('b', ['home']), agent('c', ['work', 'home'])]
    expect(eligibleAgents(agents, 'work')).toEqual(['a', 'c'])
  })

  it('skips a stopped agent', () => {
    expect(eligibleAgents([agent('a', ['work'], true)], 'work')).toEqual([])
  })
})
