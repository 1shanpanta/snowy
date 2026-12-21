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

describe('agent tabs', () => {
  it('opens in the background and records the owner', () => {
    const mine = store.open('https://a.com', 'work', 'work-main', false)!
    const group = store.ensureGroup('work', 'Agent: claude')!
    const tab = store.open('https://b.com', 'work', group.id, false, { activate: false, owner: 'claude' })!
    expect(store.activeId).toBe(mine.id)
    expect(tab.owner).toBe('claude')
    expect(tab.groupId).toBe(group.id)
  })
  it('reuses one group per name and rejects an unknown profile', () => {
    const first = store.ensureGroup('work', 'Agent: claude')
    expect(store.ensureGroup('work', 'Agent: claude')?.id).toBe(first?.id)
    expect(store.ensureGroup('nope', 'Agent: claude')).toBeNull()
  })
  it('restores a closed agent tab as a tab the user owns', () => {
    const group = store.ensureGroup('work', 'Agent: claude')!
    const tab = store.open('https://b.com', 'work', group.id, false, { owner: 'claude' })!
    store.close(tab.id)
    expect(store.reopen('work', 1)[0]?.owner).toBeNull()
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

describe('spaces', () => {
  it('adds a space with a Main group, and tabs can open in it', () => {
    const space = store.addProfile('  Side   Hustle ')!
    expect(space).toEqual({ id: 'side-hustle', name: 'Side Hustle' })
    expect(store.snapshot().groups).toContainEqual({ id: 'side-hustle-main', profileId: 'side-hustle', name: 'Main' })
    expect(store.open('https://a.com', 'side-hustle', 'side-hustle-main', false)).not.toBeNull()
  })
  it('keeps ids unique when two spaces share a name', () => {
    const first = store.addProfile('Work')!
    const second = store.addProfile('Work')!
    expect([first.id, second.id]).toEqual(['work-2', 'work-3'])
  })
  it('refuses an empty name and cuts a long one', () => {
    expect(store.addProfile('   ')).toBeNull()
    expect(store.addProfile('x'.repeat(100))?.name).toHaveLength(40)
  })
  it('names a space with no letters or digits "space"', () => {
    expect(store.addProfile('!!!')?.id).toBe('space')
  })
  it('renames a space and refuses an empty name or an unknown id', () => {
    expect(store.renameProfile('work', ' Job ')).toBe(true)
    expect(store.snapshot().profiles.find((p) => p.id === 'work')?.name).toBe('Job')
    expect(store.renameProfile('work', '  ')).toBe(false)
    expect(store.renameProfile('nope', 'x')).toBe(false)
  })
  it('does not let a rename leak into the next store', () => {
    store.renameProfile('work', 'Changed')
    expect(new TabStore(profiles, groups).snapshot().profiles[0]?.name).toBe('Work')
  })
  it('removes a space with its tabs, groups and closed tabs', () => {
    const a = store.open('https://a.com', 'work', 'work-main', false)!
    const closed = store.open('https://b.com', 'work', 'work-main', false)!
    store.close(closed.id)
    store.open('https://c.com', 'personal', 'personal-main', false)
    expect(store.removeProfile('work')).toEqual([a.id])
    const snap = store.snapshot()
    expect(snap.profiles.map((p) => p.id)).toEqual(['personal'])
    expect(snap.groups.map((g) => g.id)).toEqual(['personal-main'])
    expect(snap.tabs).toHaveLength(1)
    expect(snap.closedCount['work']).toBeUndefined()
  })
  it('moves off the active tab when its space is removed', () => {
    store.open('https://c.com', 'personal', 'personal-main', false)
    const inWork = store.open('https://a.com', 'work', 'work-main', false)!
    expect(store.activeId).toBe(inWork.id)
    store.removeProfile('work')
    expect(store.activeId).not.toBe(inWork.id)
  })
  it('keeps the last space', () => {
    store.removeProfile('work')
    expect(store.removeProfile('personal')).toBeNull()
    expect(store.snapshot().profiles).toHaveLength(1)
  })
})
