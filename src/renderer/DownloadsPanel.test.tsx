import { beforeEach, expect, it, vi } from 'vitest'
import { byClass, event, findAll, mount, propsOf, type FakeNode } from './test-dom'
import type { DownloadEntry } from '../shared/downloads'
import DownloadsPanel from './DownloadsPanel'

const download = vi.fn()
const clearDownloads = vi.fn()
const close = vi.fn()
const focusPage = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(window, { snowy: { download, clearDownloads, focusPage } })
})

const entry = (patch: Partial<DownloadEntry>): DownloadEntry => ({
  id: 7, name: 'a.zip', state: 'running', received: 12_000_000, total: 80_000_000, by: null, canRetry: false, ...patch
})
const show = (...list: DownloadEntry[]) => mount(<DownloadsPanel list={list} onClose={close} />)
const labels = (root: FakeNode) => findAll(root, (n) => n.nodeName === 'BUTTON').map((n) => n.getAttribute('aria-label') ?? n.textContent)
const click = (root: FakeNode, label: string) =>
  propsOf(findAll(root, (n) => n.nodeName === 'BUTTON' && n.getAttribute('aria-label') === label)[0]!).onClick()
const detail = (root: FakeNode) => byClass(root, 'download-detail')[0]!.textContent

it.each<[string, Partial<DownloadEntry>, string, string[]]>([
  ['running', {}, '12 of 80 MB', ['Cancel a.zip', 'Pause a.zip']],
  ['starting again', { waiting: true, received: 0, total: 0 }, 'Starting', ['Cancel a.zip']],
  ['paused', { state: 'paused' }, 'Paused · 12 of 80 MB', ['Cancel a.zip', 'Resume a.zip', 'Clear finished']],
  ['done', { state: 'done', received: 80_000_000, by: 'bot' }, '80 MB · bot', ['a.zip', 'Remove from the list a.zip', 'Show in Finder a.zip']],
  ['failed', { state: 'failed', canRetry: true }, 'Failed', ['Remove from the list a.zip', 'Retry a.zip']],
  ['failed for good', { state: 'failed' }, 'Failed', ['Remove from the list a.zip']],
  ['cancelled', { state: 'cancelled' }, 'Cancelled', ['Remove from the list a.zip']]
])('a %s download shows its state and only the actions that fit', async (_name, patch, text, buttons) => {
  const { container } = await show(entry(patch))
  expect(detail(container)).toBe(text)
  const expected = buttons.filter((label) => label !== 'Clear finished')
  const clear = !['running', 'paused'].includes(entry(patch).state)
  expect(labels(container)).toEqual(clear ? ['Clear finished', ...expected] : expected)
})

it('sends the id and the action, never a path', async () => {
  const { container, act } = await show(entry({ state: 'done' }))
  await act(() => click(container, 'Show in Finder a.zip'))
  await act(() => propsOf(byClass(container, 'download-name')[0]!).onClick())
  await act(() => click(container, 'Remove from the list a.zip'))
  expect(download.mock.calls).toEqual([[7, 'reveal'], [7, 'open'], [7, 'remove']])
})

it('closes on Escape and says when the list is empty', async () => {
  const { container, act } = await show()
  expect(byClass(container, 'panel-empty')[0]?.textContent).toBe('No downloads')
  await act(() => propsOf(byClass(container, 'downloads')[0]!).onKeyDown(event({ key: 'a' })))
  expect(close).not.toHaveBeenCalled()
  await act(() => propsOf(byClass(container, 'downloads')[0]!).onKeyDown(event({ key: 'Escape' })))
  expect(close).toHaveBeenCalledOnce()
  expect(focusPage).toHaveBeenCalledOnce()
})

it('takes the keyboard when the row that had it goes, and leaves it anywhere else', async () => {
  const { container, render } = await show(entry({ state: 'done' }))
  const panel = byClass(container, 'downloads')[0]!
  document.body.focus()
  await render(<DownloadsPanel list={[]} onClose={close} />)
  expect(document.activeElement).toBe(panel)
  const field = document.createElement('input')
  field.focus()
  await render(<DownloadsPanel list={[entry({})]} onClose={close} />)
  expect(document.activeElement).toBe(field)
  // Only bytes arrived, so nothing took the keyboard from the text the user reads.
  document.body.focus()
  await render(<DownloadsPanel list={[entry({ received: 13_000_000 })]} onClose={close} />)
  expect(document.activeElement).toBe(document.body)
})
