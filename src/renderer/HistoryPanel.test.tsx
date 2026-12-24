import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { byClass, event, findAll, mount, propsOf, type FakeNode } from './test-dom'
import type { Visit } from '../shared/history'
import HistoryPanel from './HistoryPanel'

const NOW = new Date(2026, 4, 10, 12, 0)
const visit = (n: number, when: Date | null = NOW): Visit => ({
  url: `https://www.a.com/${n}`, title: `Page ${n}`, profileId: 'personal', ...(when && { at: when.getTime() })
})

const open = vi.fn()
const historyRemove = vi.fn()
let changed: () => void
let visits: Visit[]
const historyList = vi.fn(async (_profile: string, query: string, limit: number) => {
  const found = visits.filter((entry) => entry.title.includes(query))
  return { visits: found.slice(0, limit), more: found.length > limit }
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  vi.setSystemTime(NOW)
  vi.clearAllMocks()
  visits = []
  Object.assign(window, { snowy: { historyList, historyRemove, open, onHistory: (cb: () => void) => ((changed = cb), () => undefined) } })
})
afterEach(() => void vi.useRealTimers())

const panel = () => mount(<HistoryPanel where={{ profileId: 'personal', groupId: 'personal-main' }} asked={0} />)
const days = (root: FakeNode) => byClass(root, 'history-day').map((node) => node.textContent)
const rows = (root: FakeNode) => byClass(root, 'history-page')
const input = (root: FakeNode) => findAll(root, (n) => n.nodeName === 'INPUT')[0]!
const type = (text: string) => event({ target: { value: text } })

describe('HistoryPanel', () => {
  it('groups the pages by day, newest first, with the site and no www', async () => {
    visits = [visit(1), visit(2), visit(3, new Date(2026, 4, 9, 23, 59)), visit(4, new Date(2026, 4, 1)), visit(5, null)]
    const page = await panel()
    expect(days(page.container)).toEqual(['Today', 'Yesterday', new Date(2026, 4, 1).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }), 'Earlier'])
    expect(rows(page.container)).toHaveLength(5)
    expect(byClass(page.container, 'site')[0]!.textContent).toBe('a.com')
  })

  it('tells an empty history from a search with no match', async () => {
    const page = await panel()
    expect(page.container.textContent).toContain('No history in this space.')
    await page.act(() => propsOf(input(page.container)).onChange(type('zzz')))
    expect(page.container.textContent).toContain('No page matches.')
  })

  it('opens a page in the group in front, and removes one from its space', async () => {
    visits = [visit(1)]
    const page = await panel()
    await page.act(() => propsOf(rows(page.container)[0]!).onClick(event()))
    expect(open).toHaveBeenCalledWith('https://www.a.com/1', 'personal', 'personal-main', false)
    await page.act(() => propsOf(byClass(page.container, 'delete')[0]!).onClick(event()))
    expect(historyRemove).toHaveBeenCalledWith('personal', 'https://www.a.com/1')
  })

  it('reads again when the history changes', async () => {
    visits = [visit(1)]
    const page = await panel()
    visits = [visit(2), visit(1)]
    await page.act(() => changed())
    expect(rows(page.container)).toHaveLength(2)
  })

  it('takes one more page at the end of the list, and starts over for a search', async () => {
    visits = Array.from({ length: 250 }, (_, n) => visit(n))
    const page = await panel()
    const scroll = (scrollTop: number) =>
      page.act(() => propsOf(byClass(page.container, 'panel-list')[0]!).onScroll(event({ currentTarget: { scrollTop, clientHeight: 500, scrollHeight: 4200 } })))
    expect(rows(page.container)).toHaveLength(100)
    await scroll(0)
    expect(rows(page.container)).toHaveLength(100)
    await scroll(3700)
    expect(rows(page.container)).toHaveLength(200)
    await page.act(() => propsOf(input(page.container)).onChange(type('Page')))
    expect(rows(page.container)).toHaveLength(100)
  })

  it('renames the days at midnight', async () => {
    visits = [visit(1)]
    const page = await panel()
    await page.act(() => {
      vi.setSystemTime(new Date(2026, 4, 11, 0, 1))
      vi.advanceTimersByTime(30_000)
    })
    expect(days(page.container)).toEqual(['Yesterday'])
  })
})
