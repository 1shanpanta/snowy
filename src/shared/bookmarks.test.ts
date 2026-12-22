import { describe, expect, it } from 'vitest'
import {
  editBookmark,
  inFolder,
  keyOf,
  mergeBookmarks,
  parseBookmarksHtml,
  parseChromiumBookmarks,
  parseSavedBookmarks,
  removeBookmark,
  searchBookmarks,
  type Bookmark
} from './bookmarks'

describe('changing saved bookmarks', () => {
  const work: Bookmark = { title: 'Mail', url: 'https://mail.example/', folder: ['Work'] }
  const nested: Bookmark = { title: 'Docs', url: 'https://docs.example/', folder: ['Work', 'Deep'] }
  const home: Bookmark = { title: 'Mail at home', url: 'https://mail.example/', folder: ['Home'] }
  const list = [work, nested, home]

  it('removes the page from one folder and keeps the same page in another', () => {
    expect(removeBookmark(list, keyOf(work))).toEqual([nested, home])
  })

  it('finds a folder with its subfolders, and not a folder that only starts with the same text', () => {
    expect(list.filter((bookmark) => inFolder(bookmark, ['Work']))).toEqual([work, nested])
    expect(inFolder({ ...work, folder: ['Workshop'] }, ['Work'])).toBe(false)
    expect(inFolder({ ...work, folder: ['Other', 'Work'] }, ['Work'])).toBe(false)
  })

  it('never matches every bookmark for an empty folder path', () => {
    expect(list.some((bookmark) => inFolder(bookmark, []))).toBe(false)
  })

  it('edits in place and keeps the folder', () => {
    expect(editBookmark(list, keyOf(nested), ' Manual ', ' https://manual.example ')).toEqual({
      all: [work, { title: 'Manual', url: 'https://manual.example/', folder: ['Work', 'Deep'] }, home]
    })
  })

  it('refuses a script address, a page the folder already has, and a bookmark that is gone', () => {
    const twin: Bookmark = { ...work, url: 'https://twin.example/' }
    expect(editBookmark(list, keyOf(work), 'x', 'javascript:alert(1)')).toHaveProperty('error')
    expect(editBookmark([work, twin], keyOf(twin), 'x', work.url)).toHaveProperty('error')
    expect(editBookmark([home], keyOf(work), 'x', work.url)).toHaveProperty('error')
  })

  it('refuses an address that is too long once it is encoded, so a saved bookmark is never lost on restart', () => {
    expect(editBookmark(list, keyOf(work), 'x', `https://a.example/?q=${'あ'.repeat(600)}`)).toHaveProperty('error')
  })

  it('keeps a folder with a slash in its name apart from nested folders', () => {
    expect(keyOf({ ...work, folder: ['a/b'] })).not.toBe(keyOf({ ...work, folder: ['a', 'b'] }))
  })
})

const CHROMIUM = JSON.stringify({
  roots: {
    bookmark_bar: {
      children: [
        { type: 'url', name: 'Example', url: 'https://example.com/' },
        {
          type: 'folder',
          name: 'Dev',
          children: [
            { type: 'url', name: 'MDN', url: 'https://developer.mozilla.org/' },
            { type: 'folder', name: 'Deep', children: [{ type: 'url', name: 'Node', url: 'https://nodejs.org/' }] }
          ]
        },
        { type: 'url', name: 'Bookmarklet', url: 'javascript:alert(1)' }
      ]
    },
    other: { children: [{ type: 'url', name: '', url: 'http://localhost:3000/a' }] },
    synced: { children: [] }
  }
})

describe('parseChromiumBookmarks', () => {
  it('keeps the folder path of each bookmark, starting at its root', () => {
    expect(parseChromiumBookmarks(CHROMIUM)).toEqual([
      { title: 'Example', url: 'https://example.com/', folder: ['Bookmarks bar'] },
      { title: 'MDN', url: 'https://developer.mozilla.org/', folder: ['Bookmarks bar', 'Dev'] },
      { title: 'Node', url: 'https://nodejs.org/', folder: ['Bookmarks bar', 'Dev', 'Deep'] },
      { title: 'localhost', url: 'http://localhost:3000/a', folder: ['Other bookmarks'] }
    ])
  })

  it('drops a javascript: bookmarklet', () => {
    expect(parseChromiumBookmarks(CHROMIUM).some((b) => b.url.startsWith('javascript:'))).toBe(false)
  })

  it('cuts a long title before an emoji and not through it', () => {
    const file = { roots: { bookmark_bar: { children: [{ type: 'url', name: `${'a'.repeat(199)}😀`, url: 'https://a.example/' }] } } }
    expect(parseChromiumBookmarks(JSON.stringify(file))[0]?.title).toBe('a'.repeat(199))
  })

  it('gives an empty list for bad JSON or a file with no roots', () => {
    expect(parseChromiumBookmarks('not json')).toEqual([])
    expect(parseChromiumBookmarks('{}')).toEqual([])
  })
})

const HTML = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3 ADD_DATE="1">Work</H3>
  <DL><p>
    <DT><A HREF="https://a.example/?x=1&amp;y=2" ADD_DATE="2">A &amp; B</A>
    <DT><H3>Inner</H3>
    <DL><p>
      <DT><A HREF="https://inner.example/">Inner page</A>
    </DL><p>
    <DT><A HREF="https://after.example/">After inner</A>
  </DL><p>
  <DT><A HREF="https://top.example/">Top</A>
  <DT><A HREF="javascript:void(0)">Script</A>
</DL><p>`

describe('parseBookmarksHtml', () => {
  it('follows the nesting of folders and decodes entities', () => {
    expect(parseBookmarksHtml(HTML)).toEqual([
      { title: 'A & B', url: 'https://a.example/?x=1&y=2', folder: ['Work'] },
      { title: 'Inner page', url: 'https://inner.example/', folder: ['Work', 'Inner'] },
      { title: 'After inner', url: 'https://after.example/', folder: ['Work'] },
      { title: 'Top', url: 'https://top.example/', folder: [] }
    ])
  })

  it('gives an empty list for text with no bookmarks', () => {
    expect(parseBookmarksHtml('hello')).toEqual([])
  })
})

describe('mergeBookmarks', () => {
  const a: Bookmark = { title: 'A', url: 'https://a.example/', folder: ['X'] }
  it('skips a page that is already in the same folder', () => {
    const { all, added } = mergeBookmarks([a], [a, { ...a, title: 'A again' }])
    expect(added).toBe(0)
    expect(all).toEqual([a])
  })
  it('keeps the same page in another folder', () => {
    const { all, added } = mergeBookmarks([a], [{ ...a, folder: ['Y'] }])
    expect(added).toBe(1)
    expect(all).toHaveLength(2)
  })
})

describe('searchBookmarks', () => {
  const list: Bookmark[] = [
    { title: 'React docs', url: 'https://react.dev/', folder: ['Dev'] },
    { title: 'Recipes', url: 'https://food.example/', folder: ['Home'] }
  ]
  it('needs every word to match the title, address or folder', () => {
    expect(searchBookmarks(list, 'react dev', 10).map((b) => b.title)).toEqual(['React docs'])
    expect(searchBookmarks(list, 'react home', 10)).toEqual([])
  })
  it('returns nothing for an empty query and respects the limit', () => {
    expect(searchBookmarks(list, '  ', 10)).toEqual([])
    expect(searchBookmarks(list, 'e', 1)).toHaveLength(1)
  })
})

describe('parseSavedBookmarks', () => {
  it('skips a bad entry and survives bad JSON', () => {
    const text = JSON.stringify({ bookmarks: [{ title: 'ok', url: 'https://ok.example/', folder: ['F'] }, { url: 'file:///etc/passwd' }, 5] })
    expect(parseSavedBookmarks(text)).toEqual([{ title: 'ok', url: 'https://ok.example/', folder: ['F'] }])
    expect(parseSavedBookmarks('{{')).toEqual([])
  })
})
