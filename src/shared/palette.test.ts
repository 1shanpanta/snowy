import { describe, expect, it } from 'vitest'
import { availableCommands, buildResults, expandBang, type CommandName, type PaletteTab } from './palette'

const tabs: PaletteTab[] = [
  { id: 't1', title: 'Pull request 12', url: 'https://github.com/a/b/pull/12', profile: 'Work' },
  { id: 't2', title: 'Spitz photos', url: 'https://example.com/spitz', profile: 'Passion' }
]
const all: CommandName[] = ['new-tab', 'reopen-tab', 'home', 'stop-agents']

describe('expandBang', () => {
  it('turns !gh into a GitHub search with the query encoded', () => {
    expect(expandBang('!gh react hooks')).toEqual({
      name: 'GitHub',
      url: 'https://github.com/search?q=react%20hooks',
      query: 'react hooks'
    })
  })
  it('ignores an unknown bang, and a bang with no query', () => {
    expect(expandBang('!nope text')).toBeNull()
    expect(expandBang('!gh')).toBeNull()
    expect(expandBang('!gh   ')).toBeNull()
  })
  it.each(['!constructor x', '!__proto__ x'])('offers a search for "%s", which is not a bang', (text) => {
    expect(buildResults(text, [], [])[0]).toMatchObject({ id: 'typed', hint: 'Search' })
  })
})

describe('availableCommands', () => {
  const idle = { canReopen: false, canOpenLast: false, agentsStopped: false }

  it('offers Open last only when there is a mention to open', () => {
    expect(availableCommands(idle)).not.toContain('open-last')
    expect(availableCommands({ ...idle, canOpenLast: true })).toContain('open-last')
  })

  it('offers reopen only with a closed tab, and resume only while stopped', () => {
    expect(availableCommands(idle)).toEqual(['new-tab', 'home', 'stop-agents'])
    expect(availableCommands({ ...idle, canReopen: true, agentsStopped: true })).toEqual([
      'new-tab',
      'reopen-tab',
      'home',
      'resume-agents'
    ])
  })

  it('shows Open last in the command bar for the typed text "last"', () => {
    const items = buildResults('last', [], availableCommands({ ...idle, canOpenLast: true }))
    expect(items.map((item) => item.label)).toContain('Open last')
  })
})

describe('buildResults', () => {
  it('puts what Enter does for the typed text first: a bang search', () => {
    const [first] = buildResults('!yt japanese spitz', tabs, all)
    expect(first).toMatchObject({ id: 'typed', hint: 'Bang' })
    expect(first?.action).toEqual({
      type: 'open',
      input: 'https://www.youtube.com/results?search_query=japanese%20spitz'
    })
  })

  it('treats a host as Go and other text as Search', () => {
    expect(buildResults('example.com', [], [])[0]).toMatchObject({ label: 'Open example.com', hint: 'Go' })
    expect(buildResults('how to cook rice', [], [])[0]).toMatchObject({ hint: 'Search' })
  })

  it('refuses to offer a blocked scheme as typed text', () => {
    expect(buildResults('javascript:alert(1)', [], [])).toEqual([])
  })

  it('finds a tab by title or URL, ignoring case', () => {
    const ids = buildResults('SPITZ', tabs, all).map((item) => item.id)
    expect(ids).toContain('tab:t2')
    expect(ids).not.toContain('tab:t1')
    expect(buildResults('github.com/a', tabs, all).map((item) => item.id)).toContain('tab:t1')
  })

  it('finds a command by its name and only lists available ones', () => {
    expect(buildResults('stop', tabs, all).map((item) => item.id)).toContain('cmd:stop-agents')
    expect(buildResults('stop', tabs, ['new-tab']).map((item) => item.id)).not.toContain('cmd:stop-agents')
  })

  it('lists tabs, then commands for an empty query, with no typed item', () => {
    const ids = buildResults('  ', tabs, all).map((item) => item.id)
    expect(ids).toEqual(['tab:t1', 'tab:t2', 'cmd:new-tab', 'cmd:reopen-tab', 'cmd:home', 'cmd:stop-agents'])
  })

  it('caps matching tabs at 5', () => {
    const many = Array.from({ length: 20 }, (_, i): PaletteTab => ({ id: `x${i}`, title: `Page ${i}`, url: 'https://a.com', profile: 'W' }))
    expect(buildResults('page', many, []).filter((item) => item.id.startsWith('tab:'))).toHaveLength(5)
  })
})

describe('history in the command bar', () => {
  const visit = (url: string, title = '') => ({ url, title, profileId: 'personal' })

  it('lists at most five pages after the bookmarks and before the commands', () => {
    const bookmarks = [{ title: 'Saved home', url: 'https://home.com/', folder: [] }]
    const history = [1, 2, 3, 4, 5, 6].map((n) => visit(`https://home.com/${n}`, `Home ${n}`))
    const items = buildResults('home', [], all, bookmarks, history)
    expect(items.map((item) => item.hint)).toEqual(['Search', 'Bookmark', ...Array(5).fill('History'), 'Command'])
    expect(items[2]).toEqual({
      id: 'history:https://home.com/1',
      label: 'Home 1',
      hint: 'History',
      action: { type: 'open', input: 'https://home.com/1' }
    })
  })

  it('gives a line the same id wherever it stands, and one page in two folders two ids', () => {
    const saved = { title: 'Saved', url: 'https://home.com/s', folder: ['A'] }
    const copy = { ...saved, folder: ['B'] }
    const ids = (bookmarks: typeof saved[]) => buildResults('home', [], [], bookmarks, []).map((item) => item.id)
    expect(ids([copy, saved]).slice(1)).toEqual(ids([saved, copy]).slice(1).reverse())
    expect(new Set(ids([saved, copy])).size).toBe(3)
  })

  it('shows the address of a page with no title', () => {
    expect(buildResults('a.com', [], [], [], [visit('https://a.com/')])[1]?.label).toBe('https://a.com/')
  })
})
