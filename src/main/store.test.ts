import { beforeEach, describe, expect, it } from 'vitest'
import { CLOSED_LIMIT, TabStore } from './store'

const profiles = [
  { id: 'work', name: 'Work' },
  { id: 'personal', name: 'Personal' }
]
const groups = [
  { id: 'work-main', profileId: 'work', name: 'Main' },
  { id: 'personal-main', profileId: 'personal', name: 'Main' }
]

let store: TabStore
beforeEach(() => {
  store = new TabStore(profiles, groups)
})

describe('open', () => {
  it('reuses a tab with the same URL in the same profile', () => {
    const first = store.open('https://a.com/', 'work', 'work-main', true)
    const second = store.open('https://a.com', 'work', 'work-main', true)
    expect(second?.id).toBe(first?.id)
    expect(store.snapshot().tabs).toHaveLength(1)
  })
  it('does not reuse across profiles', () => {
    store.open('https://a.com', 'work', 'work-main', true)
    store.open('https://a.com', 'personal', 'personal-main', true)
    expect(store.snapshot().tabs).toHaveLength(2)
  })
  it('opens a second copy when reuse is off', () => {
    store.open('https://a.com', 'work', 'work-main', false)
    store.open('https://a.com', 'work', 'work-main', false)
    expect(store.snapshot().tabs).toHaveLength(2)
  })
  it('falls back to the first group of the profile for an unknown group', () => {
    const tab = store.open('https://a.com', 'work', 'missing', false)
    expect(tab?.groupId).toBe('work-main')
  })
})

describe('close and reopen', () => {
  it('keeps only the last 5 closed tabs', () => {
    const ids = Array.from({ length: CLOSED_LIMIT + 2 }, (_, n) =>
      store.open(`https://a.com/${n}`, 'work', 'work-main', false)!.id
    )
    ids.forEach((id) => store.close(id))
    expect(store.snapshot().closedCount['work']).toBe(CLOSED_LIMIT)
  })
  it('restores closed tabs in their old order', () => {
    const a = store.open('https://a.com/1', 'work', 'work-main', false)!
    const b = store.open('https://a.com/2', 'work', 'work-main', false)!
    const c = store.open('https://a.com/3', 'work', 'work-main', false)!
    ;[a, b, c].forEach((tab) => store.close(tab.id))
    const urls = store.reopen('work', 5).map((tab) => tab.url)
    expect(urls).toEqual(['https://a.com/1', 'https://a.com/2', 'https://a.com/3'])
  })
  it('keeps each profile list apart', () => {
    const work = store.open('https://w.com', 'work', 'work-main', false)!
    store.close(work.id)
    expect(store.reopen('personal', 5)).toHaveLength(0)
    expect(store.reopen('work', 5)).toHaveLength(1)
  })
  it('reopens a single tab when asked for one', () => {
    const a = store.open('https://a.com/1', 'work', 'work-main', false)!
    const b = store.open('https://a.com/2', 'work', 'work-main', false)!
    store.close(a.id)
    store.close(b.id)
    expect(store.reopen('work', 1).map((tab) => tab.url)).toEqual(['https://a.com/2'])
  })
  it('activates a neighbor after closing the active tab', () => {
    const a = store.open('https://a.com/1', 'work', 'work-main', false)!
    const b = store.open('https://a.com/2', 'work', 'work-main', false)!
    store.close(b.id)
    expect(store.activeId).toBe(a.id)
  })
  it('has no active tab after closing the last one', () => {
    const a = store.open('https://a.com', 'work', 'work-main', false)!
    store.close(a.id)
    expect(store.activeId).toBeNull()
  })
})
