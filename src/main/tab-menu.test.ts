import { describe, expect, it, vi } from 'vitest'
import { tab } from '../renderer/test-dom'
import { tabMenu, tabsBelow, type TabActions } from './tab-menu'

const share = [{ label: 'Share with bot' }]
const tabs = [
  tab({ id: 'a' }),
  tab({ id: 'other', groupId: 'work-main', profileId: 'work' }),
  tab({ id: 'b' }),
  tab({ id: 'c' })
]
const actions = (): TabActions => ({
  newBelow: vi.fn(), reload: vi.fn(), duplicate: vi.fn(), setMuted: vi.fn(),
  copyAddress: vi.fn(), close: vi.fn(), closeMany: vi.fn(), reopen: vi.fn()
})

function menu(id: string, over = {}, all = tabs, did = actions()) {
  const found = { ...all.find((t) => t.id === id)!, ...over }
  const items = tabMenu(found, all, { canReopen: false, share }, did)
  const item = (label: string) => items.find((entry) => entry.label === label)
  const click = (label: string) => (item(label)!.click as () => void)()
  return { items, item, click, did }
}

it('lists the tabs under one in its group only', () => {
  expect(tabsBelow(tabs, tabs[0]!).map((t) => t.id)).toEqual(['b', 'c'])
  expect(tabsBelow(tabs, tabs[3]!)).toEqual([])
})

describe('the menu of a tab', () => {
  it('has the tab actions, then the share items', () => {
    expect(menu('a').items.map((entry) => entry.label ?? entry.type)).toEqual([
      'New Tab Below', 'Reload', 'Duplicate', 'Mute', 'Copy Address', 'separator',
      'Close', 'Close Others', 'Close Tabs Below', 'Reopen Closed Tab', 'separator', 'Share with bot'
    ])
  })

  it('skips pinned tabs, and closes none from the menu of a pinned one', () => {
    const all = [tab({ id: 'a' }), tab({ id: 'p', pinned: true }), tab({ id: 'b' }), tab({ id: 'c' })]
    const { click, did } = menu('a', {}, all)
    click('Close Others')
    expect(did.closeMany).toHaveBeenLastCalledWith(['b', 'c'])
    click('Close Tabs Below')
    expect(did.closeMany).toHaveBeenLastCalledWith(['b', 'c'])
    const { item } = menu('p', {}, all)
    expect([item('Close Others')!.enabled, item('Close Tabs Below')!.enabled]).toEqual([false, false])
  })

  it('closes the others and the ones below of its own group', () => {
    const { click, did } = menu('b')
    click('Close Others')
    expect(did.closeMany).toHaveBeenLastCalledWith(['a', 'c'])
    click('Close Tabs Below')
    expect(did.closeMany).toHaveBeenLastCalledWith(['c'])
  })

  it.each([
    ['c', 'Close Tabs Below', false],
    ['a', 'Close Tabs Below', true],
    ['other', 'Close Others', false],
    ['other', 'Close Tabs Below', false]
  ])('for tab %s, %s is enabled: %s', (id, label, enabled) => {
    expect(menu(id).item(label)!.enabled).toBe(enabled)
  })

  it('offers no new tab and no copy in the group of an agent', () => {
    const { item } = menu('a', { owner: 'bot' })
    expect(item('Duplicate')).toBeUndefined()
    expect(item('New Tab Below')).toBeUndefined()
    expect(item('Close')).toBeDefined()
  })

  it.each(['about:blank', 'blob:https://a.com/1', ''])('cannot duplicate %j', (url) => {
    expect(menu('a', { url }).item('Duplicate')!.enabled).toBe(false)
  })

  it('turns the sound of a muted tab on, and off for another', () => {
    const muted = menu('a', { muted: true })
    muted.click('Unmute')
    expect(muted.did.setMuted).toHaveBeenCalledWith(false)
    const loud = menu('a')
    loud.click('Mute')
    expect(loud.did.setMuted).toHaveBeenCalledWith(true)
  })

  it('greys Reopen Closed Tab when nothing was closed', () => {
    expect(menu('a').item('Reopen Closed Tab')!.enabled).toBe(false)
  })
})
