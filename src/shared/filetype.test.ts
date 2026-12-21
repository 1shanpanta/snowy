import { describe, expect, it } from 'vitest'
import { opensInTab } from './filetype'

describe('opensInTab', () => {
  it('opens pages, pictures, pdf and media in a tab', () => {
    for (const name of ['a.html', 'b.PDF', 'c.png', 'd.mp4', 'e.json', '/x/y.z/w.webm']) {
      expect(opensInTab(name), name).toBe(true)
    }
  })

  it('does not open archives, installers or documents in a tab', () => {
    for (const name of ['/Users/me/Downloads/update-redmine.zip', 'a.dmg', 'b.docx', 'c.xlsx', 'd.pkg', 'e.app']) {
      expect(opensInTab(name), name).toBe(false)
    }
  })

  it('does not treat a dot in a folder name, or no extension, as a type', () => {
    expect(opensInTab('/a.png/readme')).toBe(false)
    expect(opensInTab('/a/Makefile')).toBe(false)
    expect(opensInTab('/a/.hidden')).toBe(false)
  })
})
