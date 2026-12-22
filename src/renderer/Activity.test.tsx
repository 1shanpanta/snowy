import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActivityEntry } from '../shared/activity'
import { byText, event, findAll, mount, propsOf } from './test-dom'
import Activity from './Activity'

const entry = (over: Partial<ActivityEntry> = {}): ActivityEntry => ({
  at: 0, client: 'codex', session: 's1', tool: 'read_page', args: {}, ms: 1, ...over
})
let entries: ActivityEntry[]
const activity = vi.fn(async () => entries)
const saveActivity = vi.fn()

beforeEach(() => {
  entries = [entry()]
  activity.mockClear()
  saveActivity.mockClear()
  Object.assign(window, { snowy: { activity, saveActivity } })
})

const rows = (root: Parameters<typeof findAll>[0]) => findAll(root, (n) => n.nodeName === 'LI').map((n) => n.textContent)

describe('Activity', () => {
  it('is not there while the log is empty', async () => {
    const page = await mount(<Activity total={0} />)
    expect(page.container.textContent).toBe('')
  })

  it('is closed at first and asks for the list only while open', async () => {
    const page = await mount(<Activity total={1} />)
    expect(page.container.textContent).toContain('Activity 1')
    await page.render(<Activity total={2} />)
    expect(activity).not.toHaveBeenCalled()
    const toggle = (label: string) => page.act(() => propsOf(byText(page.container, 'button', label)).onClick(event()))
    await toggle('Show')
    expect(rows(page.container)).toHaveLength(1)
    entries = [entry(), entry()]
    await page.render(<Activity total={3} />)
    expect(rows(page.container)).toHaveLength(2)
    await toggle('Hide')
    await page.render(<Activity total={4} />)
    expect(rows(page.container)).toEqual([])
    expect(activity).toHaveBeenCalledTimes(2)
  })

  it('writes what happened, whether it was allowed and the error', async () => {
    entries = [
      entry({
        tool: 'type', target: 'Email', args: { text: '12 characters' }, url: 'https://a.test/in?...',
        approval: 'card', error: 'The page changed.'
      }),
      entry({ tool: 'click', approval: 'window' })
    ]
    const page = await mount(<Activity total={2} />)
    await page.act(() => propsOf(byText(page.container, 'button', 'Show')).onClick(event()))
    const [first, second] = rows(page.container)
    expect(first).toContain('codex · type "Email" · 12 characters · a.test')
    expect(first).toContain('You allowed it · The page changed.')
    expect(first).not.toContain('s1')
    expect(second).toContain('click')
    expect(second).toContain('You allowed it earlier')
  })

  it('ends a line with the size of the result', async () => {
    entries = [entry({ url: 'https://a.test/in', bytes: 1536 })]
    const page = await mount(<Activity total={1} />)
    await page.act(() => propsOf(byText(page.container, 'button', 'Show')).onClick(event()))
    expect(rows(page.container)[0]).toMatch(/a\.test · 1\.5 KB$/)
  })

  it('saves', async () => {
    const page = await mount(<Activity total={1} />)
    await page.act(() => propsOf(byText(page.container, 'button', 'Save as JSON')).onClick(event()))
    expect(saveActivity).toHaveBeenCalled()
  })
})
