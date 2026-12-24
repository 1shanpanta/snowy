import { describe, expect, it } from 'vitest'
import { addVisit, historyPage, historyUrl, MAX_VISITS, nameVisit, parseSavedHistory, searchHistory, type Visit } from './history'

const visit = (url: string, title = '', profileId = 'personal'): Visit => ({ url, title, profileId })
const A = 'https://a.com/'
const B = 'https://b.com/'

describe('historyUrl', () => {
  it.each(['file:///tmp/x', 'about:blank', 'data:text/html,hi', 'blob:https://a.com/1', 'chrome://gpu', 'not a url'])(
    'records no %s',
    (url) => expect(historyUrl(url)).toBeNull()
  )

  it('removes the user name and password', () => {
    expect(historyUrl('https://me:pw@a.com/x?q=1')).toBe('https://a.com/x?q=1')
  })

  it.each([
    'access_token', 'id_token', 'refresh_token', 'auth_token', 'session_token', 'token',
    'api_key', 'apikey', 'secret', 'password', 'Access_Token'
  ])('records no address with %s in the query', (key) => {
    expect(historyUrl(`${A}?q=1&${key}=x`)).toBeNull()
  })

  it('records no return from a sign-in, but a code or a state alone is fine', () => {
    expect(historyUrl(`${A}cb?code=1&state=2`)).toBeNull()
    expect(historyUrl(`${A}?code=1`)).toBe(`${A}?code=1`)
    expect(historyUrl(`${A}?state=ca`)).toBe(`${A}?state=ca`)
  })

  it.each([
    [`${A}doc#part`, `${A}doc`],
    [`${A}#access_token=x&type=bearer`, A],
    [`${A}#`, A],
    [`${A}#/inbox/2`, `${A}#/inbox/2`],
    [`${A}#!/inbox`, `${A}#!/inbox`],
    [`${A}#/cb?access_token=x`, A],
    [`${A}#/id_token=x`, A],
    [`${A}#!code=1&state=2`, A]
  ])('keeps of %s only %s', (url, kept) => {
    expect(historyUrl(url)).toBe(kept)
  })

  it('records no address longer than 4096 characters, counted without what is dropped', () => {
    expect(historyUrl(`${A}${'x'.repeat(4096)}`)).toBeNull()
    expect(historyUrl(`${A}#${'x'.repeat(5000)}`)).toBe(A)
  })
})

describe('addVisit', () => {
  it('keeps one entry for a space and address, newest first', () => {
    const list = addVisit([visit(B), visit(A), visit(A, '', 'work')], visit(A, 'New'))
    expect(list).toEqual([visit(A, 'New'), visit(B), visit(A, '', 'work')])
  })

  it('keeps the saved title when the new one is empty', () => {
    expect(addVisit([visit(A, 'Saved')], visit(A, ' '))).toEqual([visit(A, 'Saved')])
  })

  it('takes the place of the replaced address of the same space only, without its title', () => {
    const list = addVisit([visit(A, 'Old'), visit(A, 'Work', 'work')], visit(B), A)
    expect(list).toEqual([visit(B), visit(A, 'Work', 'work')])
  })

  it('trims a title and never cuts it through an emoji', () => {
    expect(addVisit([], visit(A, ` ${'x'.repeat(199)}😀`))[0]?.title).toBe('x'.repeat(199))
  })

  it('drops the oldest over the limit', () => {
    const full = Array.from({ length: MAX_VISITS }, (_, n) => visit(`${A}${n}`))
    const list = addVisit(full, visit(B))
    expect(list).toHaveLength(MAX_VISITS)
    expect(list.at(-1)?.url).toBe(`${A}${MAX_VISITS - 2}`)
  })
})

describe('nameVisit', () => {
  it('names the address in one space, and an empty title changes nothing', () => {
    const list = [visit(B), visit(A, 'Old'), visit(A, 'Work', 'work')]
    expect(nameVisit(list, 'personal', A, ' New ')).toEqual([visit(B), visit(A, 'New'), visit(A, 'Work', 'work')])
    expect(nameVisit(list, 'personal', A, ' ')).toEqual(list)
  })
})

describe('searchHistory', () => {
  const list = [visit(A, 'Fix the login'), visit(B, 'Login page'), visit('https://c.com/login', '', 'work')]
  const urls = (query: string, skip = new Set<string>(), limit = 5) =>
    searchHistory(list, 'personal', query, skip, limit).map((found) => found.url)

  it('needs every word in the title or the address, in one space', () => {
    expect(urls('LOGIN a.com')).toEqual([A])
    expect(urls('login')).toEqual([A, B])
    expect(urls('  ')).toEqual([])
  })

  it('leaves out the skipped addresses before the limit', () => {
    expect(urls('login', new Set([A]), 1)).toEqual([B])
  })
})

describe('historyPage', () => {
  const list = [visit(A), visit('https://c.com/', '', 'work'), visit(B)]
  const page = (query: string, limit: number) => historyPage(list, 'personal', query, limit)

  it('lists one space with an empty query, and says when there is more', () => {
    expect(page('', 1)).toEqual({ visits: [visit(A)], more: true })
    expect(page('', 2)).toEqual({ visits: [visit(A), visit(B)], more: false })
    expect(page('b.com', 5)).toEqual({ visits: [visit(B)], more: false })
  })
})

describe('parseSavedHistory', () => {
  it('keeps the time of a visit, and drops one that is no time', () => {
    const history = [{ ...visit(A), at: 1000 }, { ...visit(B), at: 'noon' }]
    expect(parseSavedHistory({ history })).toStrictEqual([{ ...visit(A), at: 1000 }, visit(B)])
  })

  it('skips a bad entry and cleans an address that was edited by hand', () => {
    const history = [
      null,
      { url: 'javascript:alert(1)', title: 'x', profileId: 'personal' },
      { url: A, title: 'no space' },
      { url: 'https://me:pw@a.com/#part', title: 5, profileId: 'personal' }
    ]
    expect(parseSavedHistory({ history })).toEqual([visit(A)])
    expect(parseSavedHistory({})).toEqual([])
  })
})
