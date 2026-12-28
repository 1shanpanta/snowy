import { expect, it, vi } from 'vitest'
import { SEARCH } from '../shared/url'
import { pageMenu } from './page-menu'

function rightClick(params: object, save: { label: string; click: () => void }[] = []) {
  const page = {
    gone: false,
    isDestroyed: () => page.gone,
    copy: vi.fn(),
    cut: vi.fn(),
    paste: vi.fn(),
    copyImageAt: vi.fn(),
    replaceMisspelling: vi.fn(),
    navigationHistory: { canGoBack: () => true, canGoForward: () => false }
  }
  const all = {
    x: 5,
    y: 7,
    linkURL: '',
    mediaType: 'none',
    selectionText: '',
    isEditable: false,
    misspelledWord: '',
    dictionarySuggestions: [],
    editFlags: { canCut: true, canCopy: true, canPaste: true },
    ...params
  }
  const openTab = vi.fn()
  const copyText = vi.fn()
  const step = vi.fn()
  const reload = vi.fn()
  const items = pageMenu(page as never, all as never, { save, openTab, copyText, step, reload })
  const click = (label: string) => (items.find((item) => item.label === label)!.click as () => void)()
  return { page, items, step, reload, openTab, copyText, click, labels: items.map((item) => item.label ?? '-') }
}

it('goes back, forward and reloads on an empty part of the page', () => {
  const { items, step, reload, labels, click } = rightClick({})
  expect(labels).toEqual(['Back', 'Forward', 'Reload'])
  expect(items.map((item) => item.enabled)).toEqual([true, false, undefined])
  click('Back')
  click('Forward')
  click('Reload')
  expect(step.mock.calls).toEqual([[-1], [1]])
  expect(reload).toHaveBeenCalledOnce()
})

it('opens or copies a link, and only copies one that snowy cannot open', () => {
  const { labels, click, openTab, copyText } = rightClick({ linkURL: 'https://a.test/x' })
  expect(labels).toEqual(['Open link in new tab', 'Copy link'])
  click('Open link in new tab')
  click('Copy link')
  expect(openTab).toHaveBeenCalledWith('https://a.test/x')
  expect(copyText).toHaveBeenCalledWith('https://a.test/x')
  for (const linkURL of ['mailto:a@a.test', 'javascript:alert(1)']) expect(rightClick({ linkURL }).labels).toEqual(['Copy link'])
})

it('searches all of the selected text, and shows a short part of it', () => {
  const { items, labels, click, openTab } = rightClick({ selectionText: ' Q&A\nabout ' + 'cats '.repeat(20) })
  expect(labels).toEqual(['Copy', 'Search for "Q&&A about cats cats cats cats..."'])
  click(items[1]!.label!)
  expect(openTab).toHaveBeenCalledWith(SEARCH + encodeURIComponent('Q&A\nabout ' + 'cats '.repeat(20).trim()))
})

it('edits a text field, with the spelling suggestions first', () => {
  const editFlags = { canCut: false, canCopy: false, canPaste: true }
  const { page, items, labels, click } = rightClick({
    isEditable: true,
    selectionText: 'helo',
    misspelledWord: 'helo',
    dictionarySuggestions: ['hello', 'help', 'hero', 'halo', 'held', 'hilo'],
    editFlags
  })
  expect(labels).toEqual(['hello', 'help', 'hero', 'halo', 'held', '-', 'Cut', 'Copy', 'Paste'])
  expect(items.slice(-3).map((item) => item.enabled)).toEqual([false, false, true])
  click('hello')
  click('Paste')
  expect(page.replaceMisspelling).toHaveBeenCalledWith('hello')
  expect(page.paste).toHaveBeenCalledOnce()
})

it('puts the link before the image when the image is a link', () => {
  const save = { label: 'Save image', click: vi.fn() }
  const { page, labels, click } = rightClick({ linkURL: 'https://a.test/', mediaType: 'image' }, [save])
  expect(labels).toEqual(['Open link in new tab', 'Copy link', '-', 'Copy image', 'Save image'])
  click('Copy image')
  click('Save image')
  expect(page.copyImageAt).toHaveBeenCalledWith(5, 7)
  expect(save.click).toHaveBeenCalledOnce()
})

it('does nothing when the page closed while the menu was open', () => {
  const { page, reload, click } = rightClick({})
  page.gone = true
  click('Reload')
  expect(reload).not.toHaveBeenCalled()
})
