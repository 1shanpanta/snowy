import { beforeEach, describe, expect, it } from 'vitest'
import { CLOSED_LIMIT, TabStore } from './store'

const profiles = [
  { id: 'work', name: 'Work' },
  { id: 'personal', name: 'Personal' }
]

let store: TabStore
beforeEach(() => {
  store = new TabStore(profiles)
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
  it('puts a tab behind its opener and the ones it opened before, not at the end', () => {
    const open = (url: string, opener?: string) => store.open(url, 'work', 'work-main', false, { activate: false, opener })!
    const first = open('https://a.com')
    open('https://b.com')
    open('https://c.com', first.id)
    open('https://d.com', first.id)
    expect(store.snapshot().tabs.map((tab) => tab.url)).toEqual(['https://a.com', 'https://c.com', 'https://d.com', 'https://b.com'])
  })
  it('puts the links of a pinned tab last, wherever the pin stands in the list', () => {
    const open = (url: string, opener?: string) => store.open(url, 'work', 'work-main', false, { activate: false, opener })!
    const pinned = open('https://a.com')
    store.pin(pinned.id, true)
    open('https://b.com')
    open('https://c.com', pinned.id)
    expect(store.snapshot().tabs.map((tab) => tab.url)).toEqual(['https://a.com', 'https://b.com', 'https://c.com'])
  })
  it('keeps what an opened tab opened with it, also after that tab closes', () => {
    const open = (url: string, opener?: string) => store.open(url, 'work', 'work-main', false, { activate: false, opener })!
    const order = () => store.snapshot().tabs.map((tab) => tab.url.at(-5)).join('')
    const a = open('https://a.com')
    open('https://z.com')
    const c = open('https://c.com', a.id)
    open('https://d.com', a.id)
    open('https://e.com', c.id)
    open('https://f.com', a.id)
    expect(order()).toBe('acedfz')
    store.close(c.id)
    open('https://g.com', a.id)
    expect(order()).toBe('aedfgz')
  })
  it('falls back to the first group of the profile for an unknown group', () => {
    const tab = store.open('https://a.com', 'work', 'missing', false)
    expect(tab?.groupId).toBe('work-main')
  })
})

describe('agent tabs', () => {
  it('opens muted in the background and records the owner, while a user tab has sound', () => {
    const mine = store.open('https://a.com', 'work', 'work-main', false)!
    const group = store.ensureGroup('work', 'Agent: claude')!
    const tab = store.open('https://b.com', 'work', group.id, false, { activate: false, owner: 'claude' })!
    expect(store.activeId).toBe(mine.id)
    expect(tab.owner).toBe('claude')
    expect(tab.groupId).toBe(group.id)
    expect(tab.muted).toBe(true)
    expect(mine.muted).toBe(false)
  })
  it('reuses one group per name and rejects an unknown profile', () => {
    const first = store.ensureGroup('work', 'Agent: claude')
    expect(store.ensureGroup('work', 'Agent: claude')?.id).toBe(first?.id)
    expect(store.ensureGroup('nope', 'Agent: claude')).toBeNull()
  })
  it('opens a reopened agent tab with sound, because the user owns it now', () => {
    const group = store.ensureGroup('work', 'Agent: claude')!
    const tab = store.open('https://b.com', 'work', group.id, false, { owner: 'claude' })!
    store.close(tab.id)
    expect(store.reopen('work', 1)[0]?.muted).toBe(false)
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

it('neither saves nor reopens a page that cannot load again', () => {
  const ids = ['blob:https://a.com/1', 'about:blank'].map((url) => store.open(url, 'work', 'work-main', false)!.id)
  expect(store.saveState().tabs).toEqual([])
  ids.forEach((id) => store.close(id))
  expect(store.reopen('work', 5)).toEqual([])
})

describe('save and restore', () => {
  it('does not save agent tabs or their group, and saves the user tabs with an extra group', () => {
    const mine = store.open('https://a.com', 'work', 'work-main', false)!
    const agentGroup = store.ensureGroup('work', 'Agent: claude')!
    store.open('https://b.com', 'work', agentGroup.id, false, { owner: 'claude' })
    const extra = store.ensureGroup('personal', 'Reading')!
    const reading = store.open('https://c.com', 'personal', extra.id, false)!
    const saved = store.saveState()
    expect(saved.tabs.map((t) => t.id)).toEqual([mine.id, reading.id])
    expect(saved.groups).toEqual([extra])
  })

  it('saves no active id when an agent tab is the active one', () => {
    const group = store.ensureGroup('work', 'Agent: claude')!
    store.open('https://b.com', 'work', group.id, false, { owner: 'claude' })
    const agent = store.get(store.snapshot().tabs[0]!.id)!
    store.activate(agent.id)
    expect(store.saveState().activeTabId).toBeNull()
  })

  it('brings back tabs asleep, in the same groups, with the same active tab', () => {
    const extra = store.ensureGroup('work', 'Reading')!
    const a = store.open('https://a.com', 'work', 'work-main', false)!
    const b = store.open('https://b.com', 'work', extra.id, false)!
    store.update(b.id, { title: 'B', favicon: 'https://b.com/f.ico' })
    store.activate(a.id)

    const fresh = new TabStore(profiles)
    fresh.restore(store.saveState())
    const snap = fresh.snapshot()
    expect(snap.tabs.map((t) => [t.id, t.groupId, t.sleeping, t.owner])).toEqual([
      [a.id, 'work-main', true, null],
      [b.id, extra.id, true, null]
    ])
    expect(snap.tabs[1]).toMatchObject({ title: 'B', favicon: 'https://b.com/f.ico' })
    expect(snap.groups).toContainEqual(extra)
    expect(fresh.activeId).toBe(a.id)
  })

  it('drops the tabs and groups of a space that no longer exists', () => {
    const extra = store.ensureGroup('work', 'Reading')!
    store.open('https://a.com', 'work', extra.id, false)
    store.open('https://b.com', 'personal', 'personal-main', false)
    const fresh = new TabStore([profiles[1]!])
    fresh.restore(store.saveState())
    const snap = fresh.snapshot()
    expect(snap.tabs.map((t) => t.url)).toEqual(['https://b.com'])
    expect(snap.groups.map((g) => g.id)).toEqual(['personal-main'])
  })

  it('puts a tab of a missing group in the first group of its space', () => {
    const fresh = new TabStore(profiles)
    fresh.restore({
      groups: [],
      tabs: [{ id: 'x', profileId: 'work', groupId: 'gone', url: 'https://a.com', title: '', favicon: null }],
      activeTabId: 'x'
    })
    expect(fresh.get('x')?.groupId).toBe('work-main')
  })

  it('falls back to the last tab when the saved active tab is unknown, and to none when empty', () => {
    const fresh = new TabStore(profiles)
    fresh.restore({
      groups: [],
      tabs: [
        { id: 'x', profileId: 'work', groupId: 'work-main', url: 'https://a.com', title: '', favicon: null },
        { id: 'y', profileId: 'work', groupId: 'work-main', url: 'https://b.com', title: '', favicon: null }
      ],
      activeTabId: 'ghost'
    })
    expect(fresh.activeId).toBe('y')
    const none = new TabStore(profiles)
    none.restore({ groups: [], tabs: [], activeTabId: null })
    expect(none.activeId).toBeNull()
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
    expect(new TabStore(profiles).snapshot().profiles[0]?.name).toBe('Work')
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
  it('stays in a space after its last tab closes', () => {
    const tab = store.open('https://a.com', 'work', 'work-main', false)!
    store.close(tab.id)
    expect(store.activeProfileId()).toBe('work')
    expect(store.reopen(store.activeProfileId(), 1).map((t) => t.url)).toEqual(['https://a.com'])
  })
  it('keeps the closed tab of the user when agent tabs close after it', () => {
    const mine = store.open('https://mine.com', 'work', 'work-main', false)!
    store.close(mine.id)
    for (let n = 0; n < CLOSED_LIMIT; n++) {
      const tab = store.open(`https://agent${n}.com`, 'work', 'work-main', false, { activate: false, owner: 'bot' })!
      store.close(tab.id)
    }
    expect(store.reopen('work', CLOSED_LIMIT).map((t) => t.url)).toContain('https://mine.com')
  })
  it('never opens an address of the user in the tab of an agent', () => {
    store.open('https://a.com', 'work', 'work-main', false, { activate: false, owner: 'bot' })
    expect(store.open('https://a.com', 'work', 'work-main', true)?.owner).toBeNull()
  })
  it('reuses a tab for an anchor but not for another hash route', () => {
    const inbox = store.open('https://a.com/#/inbox', 'work', 'work-main', false)!
    expect(store.open('https://a.com/#/settings', 'work', 'work-main', true)?.id).not.toBe(inbox.id)
    const docs = store.open('https://b.com/docs', 'work', 'work-main', false)!
    expect(store.open('https://b.com/docs#install', 'work', 'work-main', true)?.id).toBe(docs.id)
  })
  it('shows a reopened tab as asleep until it loads', () => {
    for (const url of ['https://a.com', 'https://b.com']) store.close(store.open(url, 'work', 'work-main', false)!.id)
    expect(store.reopen('work', 2).map((t) => t.sleeping)).toEqual([true, false])
  })
  it('never gives a new space the id of a deleted one', () => {
    store.removeProfile('work')
    expect(store.addProfile('Work')?.id).toBe('work-2')
    expect(store.retiredIds()).toEqual(['work'])
  })
})

describe('closeGroup', () => {
  it('closes the tabs of one group, keeps them for Reopen, and removes the group', () => {
    const task = store.ensureGroup('work', 'Task')!
    const kept = store.open('https://a.com', 'work', 'work-main', false)!
    const gone = ['https://b.com', 'https://c.com'].map((url) => store.open(url, 'work', task.id, false)!.id)
    expect(store.closeGroup(task.id)).toEqual(gone)
    const after = store.snapshot()
    expect(after.tabs.map((tab) => tab.id)).toEqual([kept.id])
    expect(after.activeTabId).toBe(kept.id)
    expect(after.groups.map((group) => group.id)).not.toContain(task.id)
    expect(after.closedCount['work']).toBe(2)
  })
  it('keeps the Main group of a space', () => {
    store.open('https://a.com', 'work', 'work-main', false)
    store.closeGroup('work-main')
    expect(store.snapshot().tabs).toEqual([])
    expect(store.snapshot().groups.map((group) => group.id)).toContain('work-main')
  })
})

describe('pin', () => {
  const urls = () => store.snapshot().tabs.map((tab) => tab.url)
  const open = (name: string, groupId = 'work-main', profileId = 'work') =>
    store.open(`https://${name}.com/`, profileId, groupId, false)!.id

  it('adds a tab at the end of the row, and puts an unpinned one first in its group', () => {
    const [a, b] = [open('a'), open('b'), open('c')]
    expect(store.pin(b, true)).toBe(true)
    expect(store.pin(a, true)).toBe(true)
    expect(store.snapshot().tabs.filter((tab) => tab.pinned).map((tab) => tab.id)).toEqual([b, a])
    expect(store.pin(a, false)).toBe(true)
    expect(urls()).toEqual(['https://a.com/', 'https://c.com/', 'https://b.com/'])
  })

  it('pins no agent tab and no tab that is gone, and changes nothing twice', () => {
    const agent = store.open('https://x.com/', 'work', 'work-main', false, { owner: 'bot' })!.id
    const mine = open('a')
    store.pin(mine, true)
    for (const [id, pinned] of [[agent, true], ['gone', true], [mine, true]] as const) expect(store.pin(id, pinned)).toBe(false)
    expect(store.get(agent)?.pinned).toBe(false)
  })

  it('is saved first, so a file cut at its limit keeps the pins, and is restored', () => {
    const [a, , c] = [open('a'), open('b'), open('c')]
    store.pin(c, true)
    store.pin(a, true)
    const fresh = new TabStore(profiles)
    fresh.restore(store.saveState())
    expect(fresh.snapshot().tabs.map((tab) => [tab.url, tab.pinned])).toEqual([
      ['https://c.com/', true],
      ['https://a.com/', true],
      ['https://b.com/', false]
    ])
  })

  it('shows no pinned tab and no agent tab in place of the last tab of a group, while a tab of the user is left', () => {
    const task = store.ensureGroup('work', 'Task')!
    const [loose, alone, pinned] = [open('a'), open('b', task.id), open('c')]
    store.pin(pinned, true)
    store.open('https://x.com/', 'work', 'work-main', false, { owner: 'bot', activate: false })
    store.activate(alone)
    store.close(alone)
    expect(store.activeId).toBe(loose)
  })

  it('shows nothing when a close leaves only pinned tabs', () => {
    const [first, second, loose] = [open('a'), open('b'), open('c')]
    store.pin(first, true)
    store.pin(second, true)
    store.close(loose)
    expect(store.activeId).toBeNull()
    store.activate(second)
    store.close(second)
    expect(store.activeId).toBeNull()
  })

  it('shows no pinned tab when the space of the tab in front is deleted', () => {
    const pinned = open('a', 'personal-main', 'personal')
    store.pin(pinned, true)
    open('b')
    store.removeProfile('work')
    expect(store.activeId).toBeNull()
  })

  it('comes back pinned from Reopen', () => {
    const a = open('a')
    store.pin(a, true)
    store.close(a)
    expect(store.reopen('work', 1)).toMatchObject([{ url: 'https://a.com/', pinned: true }])
  })

  it('goes to an unpinned neighbor when the tab in front closes', () => {
    const [a, b, c] = [open('a'), open('b'), open('c')]
    store.pin(c, true)
    store.activate(b)
    store.close(b)
    expect(store.activeId).toBe(a)
  })

  it('stays through Close Group, and moves to Main when its group goes', () => {
    const task = store.ensureGroup('work', 'Task')!
    const [kept, gone] = [open('a', task.id), open('b', task.id)]
    store.pin(kept, true)
    expect(store.closeGroup(task.id)).toEqual([gone])
    expect(store.get(kept)).toMatchObject({ groupId: 'work-main', pinned: true })
  })

  it('moves inside the row of its space, also across groups, and never into the list', () => {
    const task = store.ensureGroup('work', 'Task')!
    const [a, b, loose] = [open('a'), open('b', task.id), open('c')]
    const other = open('d', 'personal-main', 'personal')
    for (const id of [a, b, other]) store.pin(id, true)
    expect(store.move(b, a)).toBe(true)
    expect(urls().slice(-3)).toEqual(['https://b.com/', 'https://a.com/', 'https://d.com/'])
    for (const [id, target] of [[a, loose], [loose, a], [a, other]] as const) expect(store.move(id, target)).toBe(false)
  })
})

describe('move', () => {
  const urls = () => store.snapshot().tabs.map((tab) => tab.url)
  const open = (name: string, profileId = 'work', groupId = `${profileId}-main`) =>
    store.open(`https://${name}.com/`, profileId, groupId, false)!.id

  it('puts a tab before another one, up or down, and last with null', () => {
    const [a, , c] = [open('a'), open('b'), open('c')]
    expect(store.move(c, a)).toBe(true)
    expect(urls()).toEqual(['https://c.com/', 'https://a.com/', 'https://b.com/'])
    expect(store.move(c, null)).toBe(true)
    expect(store.move(a, c)).toBe(true)
    expect(urls()).toEqual(['https://b.com/', 'https://a.com/', 'https://c.com/'])
    expect(store.activeId).toBe(c)
  })

  it('leaves a tab in its group and space, and ignores a tab that is gone', () => {
    const a = open('a')
    const agent = open('b', 'work', store.ensureGroup('work', 'Agent: bot')!.id)
    const other = open('c', 'personal')
    const before = urls()
    for (const [id, target] of [[a, agent], [a, other], [a, a], [a, 'gone'], ['gone', a], ['gone', null]] as const) {
      expect(store.move(id, target)).toBe(false)
    }
    expect(urls()).toEqual(before)
  })
})
