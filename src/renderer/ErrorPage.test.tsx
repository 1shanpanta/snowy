import { expect, it, vi } from 'vitest'
import ErrorPage, { explain } from './ErrorPage'
import { byText, event, mount, propsOf } from './test-dom'

const problem = (code: string, url = 'https://shop.example/a', id = 1) => ({ id, code, url, crashed: false })

it.each([
  [problem('ERR_NAME_NOT_RESOLVED'), 'shop.example was not found', /typing mistake/],
  [problem('ERR_CONNECTION_REFUSED'), 'shop.example refused the connection', /site may be down/],
  [problem('ERR_CONNECTION_REFUSED', 'http://localhost:3000/'), 'localhost:3000 refused the connection', /your server runs/],
  [problem('ERR_CERT_DATE_INVALID'), 'The certificate of shop.example is not trusted', /did not open it/],
  [problem('ERR_SOMETHING_NEW', 'file:///a.html'), 'This page did not open', /went wrong/],
  [{ ...problem('oom'), crashed: true }, 'This page crashed', /memory/]
])('explains %o', (given, title, advice) => {
  expect(explain(given)[0]).toBe(title)
  expect(explain(given)[1]).toMatch(advice)
})

it.each([
  ['Wait', 'waitForPage'],
  ['Reload', 'reload'],
  ['Close Tab', 'close']
])('offers %s for a page that does not respond', async (label, call) => {
  const snowy = { waitForPage: vi.fn(), reload: vi.fn(), close: vi.fn() }
  Object.assign(window, { snowy })
  const page = await mount(<ErrorPage problem={{ ...problem(''), hung: true }} tabId="t1" loading={false} />)
  expect(page.container.textContent).toContain('This page does not respond')
  await page.act(() => propsOf(byText(page.container, 'button', label)).onClick(event()))
  expect(Object.entries(snowy).filter(([, fn]) => fn.mock.calls.length).map(([name]) => name)).toEqual([call])
  expect(snowy[call as keyof typeof snowy]).toHaveBeenCalledWith('t1')
})

it('loads the page again', async () => {
  const reload = vi.fn()
  Object.assign(window, { snowy: { reload } })
  const page = await mount(<ErrorPage problem={problem('ERR_TIMED_OUT')} tabId="t1" loading={false} />)
  await page.act(() => propsOf(byText(page.container, 'button', 'Try again')).onClick(event()))
  expect(reload).toHaveBeenCalledWith('t1')
})

it('says that it tries only while the page loads, so a stopped try can run again', async () => {
  const page = await mount(<ErrorPage problem={problem('ERR_TIMED_OUT')} tabId="t1" loading />)
  expect(page.container.textContent).toContain('Trying...')
  await page.act(() => page.render(<ErrorPage problem={problem('ERR_TIMED_OUT')} tabId="t1" loading={false} />))
  expect(page.container.textContent).toContain('Try again')
})
