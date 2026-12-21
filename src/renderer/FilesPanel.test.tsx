import { describe, expect, it, vi } from 'vitest'
import { byClass, event, findAll, mount, propsOf } from './test-dom'
import type { FileEntry } from '../shared/types'
import FilesPanel from './FilesPanel'

const file = (path: string, dir = false): FileEntry => ({ name: path.split('/').pop()!, path, dir })

function filesApi(roots: string[], over: object) {
  Object.assign(window, {
    snowy: { filesRoots: async () => roots, onFilesCompare: () => () => undefined, filesList: async () => [], openFile: vi.fn(), ...over }
  })
}
const type = (text: string) => event({ target: { value: text } })

describe('FilesPanel', () => {
  it('lists a search hit once when one root is inside another', async () => {
    filesApi(['/d', '/d/snowy'], { filesSearch: async () => [file('/d/snowy/shot.png')] })
    const page = await mount(<FilesPanel />)
    await page.act(() => propsOf(findAll(page.container, (n) => n.nodeName === 'INPUT')[0]!).onChange(type('shot')))
    expect(byClass(page.container, 'file')).toHaveLength(1)
  })

  it('leaves no old hit on screen after the query changes, with one root inside another', async () => {
    filesApi(['/d', '/d/snowy'], {
      filesSearch: async (_root: string, q: string) => (q === 'a' ? [file('/d/snowy/a.png'), file('/d/snowy/ab.png')] : [file('/d/snowy/b.png')])
    })
    const page = await mount(<FilesPanel />)
    const input = findAll(page.container, (n) => n.nodeName === 'INPUT')[0]!
    await page.act(() => propsOf(input).onChange(type('a')))
    await page.act(() => propsOf(input).onChange(type('b')))
    expect(byClass(page.container, 'file').map((row) => row.getAttribute('title'))).not.toContain('/d/snowy/a.png')
  })

  it('opens a folder that a search found', async () => {
    const filesList = vi.fn(async () => [file('/d/project/readme.md')])
    filesApi(['/d'], { filesSearch: async () => [file('/d/project', true)], filesList })
    const page = await mount(<FilesPanel />)
    await page.act(() => propsOf(findAll(page.container, (n) => n.nodeName === 'INPUT')[0]!).onChange(type('project')))
    await page.act(() => propsOf(byClass(page.container, 'file')[0]!).onClick(event()))
    expect(page.container.textContent).toContain('readme.md')
  })

  it('shows new files when a folder is closed and opened again, also in a folder left open inside it', async () => {
    let disk: Record<string, FileEntry[]> = { '/d': [file('/d/sub', true)], '/d/sub': [file('/d/sub/old.txt')] }
    filesApi(['/d'], { filesList: async (dir: string) => disk[dir] })
    const page = await mount(<FilesPanel />)
    const press = () => page.act(() => propsOf(byClass(page.container, 'root-name')[0]!).onClick(event()))
    await press()
    await page.act(() => propsOf(byClass(page.container, 'file')[0]!).onClick(event()))
    disk = { '/d': [file('/d/sub', true), file('/d/new.txt')], '/d/sub': [file('/d/sub/newer.txt')] }
    await press()
    await press()
    expect(page.container.textContent).toContain('new.txt')
    expect(page.container.textContent).toContain('newer.txt')
  })
})
