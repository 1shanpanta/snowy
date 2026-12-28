import { describe, expect, it, vi } from 'vitest'
import { byText, event, findAll, mount, propsOf } from './test-dom'
import SecretCard from './SecretCard'
import SignInCard from './SignInCard'
import WriteCard from './WriteCard'

const rows = async (card: React.ReactNode) => findAll((await mount(card)).container, (n) => n.nodeName === 'DD').map((n) => n.textContent)

describe('approval cards', () => {
  const write = { kind: 'write', client: 'codex', what: 'Click "Send"', minutes: 10, guard: null, device: null, from: null, sensitive: null } as const

  it('approves after a key is held, and not after a short press or a key that was already down', async () => {
    vi.useFakeTimers()
    const answer = vi.fn()
    Object.assign(window, { snowyPrompt: { answer }, setTimeout: globalThis.setTimeout })
    const { container, act } = await mount(<WriteCard data={{ ...write, sites: ['a.example'] }} />)
    const hold = () => propsOf(findAll(container, (n) => n.nodeName === 'BUTTON' && n.textContent === 'Hold to allow')[0]!)
    const press = (extra: object = {}) => act(() => hold().onKeyDown(event({ key: ' ', repeat: false, ...extra })))
    await press()
    expect(hold().className).toContain('held')
    vi.advanceTimersByTime(599)
    await act(() => hold().onKeyUp())
    vi.advanceTimersByTime(1000)
    await press({ repeat: true })
    await press({ key: 'a' })
    vi.advanceTimersByTime(1000)
    expect([answer.mock.calls, hold().className]).toEqual([[], 'primary hold'])
    await press({ key: 'Enter' })
    vi.advanceTimersByTime(600)
    expect(answer.mock.calls).toEqual([[true]])
    vi.useRealTimers()
  })

  it('shows a link with its long address last, and clipped', async () => {
    const link = `https://evil.example/?d=${'a'.repeat(600)}`
    const data = { ...write, what: link, sites: ['evil.example'], from: ['a.example', 'b.example', 'c.example', 'd.example'] }
    expect(await rows(<WriteCard data={data} />)).toEqual([
      'evil.example',
      'a.example, b.example, c.example and 1 more',
      'Open any link on evil.example for 10 minutes',
      `${link.slice(0, 500)}...`
    ])
    const text = (await mount(<WriteCard data={data} />)).container.textContent
    expect(text).toContain('codex wants to open a link')
    expect(text).toContain('This link can send what it read to evil.example.')
  })

  it.each([
    [['a.example'], 'a.example'],
    [[], 'this page']
  ])('names the one site a click covers, given %j', async (sites, site) => {
    const card = <WriteCard data={{ ...write, sites }} />
    expect(await rows(card)).toEqual(['Click "Send"', `Click, type and upload in its own tabs for 10 minutes, on ${site} only`, site])
    expect((await mount(card)).container.textContent).toContain('Other sites need their own approval. Run snowy revoke codex to stop it.')
  })

  it('keeps the words of a guarded and a device card', async () => {
    const guarded = <WriteCard data={{ ...write, sites: ['X'], guard: 'X' }} />
    expect((await rows(guarded)).slice(1)).toEqual(['Click, type and upload in its own tabs for 10 minutes, on X only', 'X'])
    expect((await mount(guarded)).container.textContent).toContain('X can ban an account')
    const device = <WriteCard data={{ ...write, sites: [], device: 'hot-a' }} />
    expect((await rows(device)).slice(1)).toEqual(['See and control the screen for 10 minutes', 'hot-a'])
    expect((await mount(device)).container.textContent).toContain('It can use every app on this device')
  })

  it('asks to open a sensitive site, with no Read row for a plain open', async () => {
    const data = { ...write, what: 'https://www.chase.com/', sites: ['chase.com'], from: [], sensitive: 'bank or payment' }
    expect(await rows(<WriteCard data={data} />)).toEqual(['chase.com', 'Open and read it for 10 minutes', 'https://www.chase.com/'])
    const text = (await mount(<WriteCard data={data} />)).container.textContent
    expect(text).toContain('codex wants to open a bank or payment site')
    expect(text).toContain('The agent can see what you see there.')
    expect(text).not.toContain('This link can send')
  })

  it('keeps the link warning on a sensitive site when the link carries data', async () => {
    const data = { ...write, what: 'https://x.gov/?d=1', sites: ['x.gov'], from: ['a.example'], sensitive: 'government' }
    expect((await rows(<WriteCard data={data} />)).slice(1, 3)).toEqual(['a.example', 'Open and read it for 10 minutes'])
    const text = (await mount(<WriteCard data={data} />)).container.textContent
    expect(text).toContain('The agent can see what you see there. This link can send what it read to x.gov.')
  })

  it('sends a name and a password, and cancels on Escape but not while an input method is open', async () => {
    const api = { answer: vi.fn(), signIn: vi.fn(), submitSecret: vi.fn() }
    Object.assign(window, { snowyPrompt: api })
    const data = { kind: 'sign-in', host: 'a.test', proxy: false, insecure: true, wrong: true } as const
    const card = await mount(<SignInCard data={data} />)
    const inputs = () => findAll(card.container, (node) => node.nodeName === 'INPUT')
    const button = () => byText(card.container, 'button', 'Sign In')
    const form = findAll(card.container, (node) => node.nodeName === 'FORM')[0]!
    expect(card.container.textContent).toContain('Sign in to a.test')
    expect(card.container.textContent).toContain('Wrong name or password. Try again.')
    expect(card.container.textContent).toContain('sent without protection')

    await card.act(() => propsOf(form).onSubmit(event()))
    expect([api.signIn.mock.calls, propsOf(button()).disabled]).toEqual([[], true])
    await card.act(() => propsOf(inputs()[0]).onChange({ target: { value: 'ada' } }))
    await card.act(() => propsOf(inputs()[1]).onChange({ target: { value: 'pw' } }))
    await card.act(() => propsOf(form).onSubmit(event()))
    expect(api.signIn.mock.calls).toEqual([['ada', 'pw']])

    const main = findAll(card.container, (node) => node.nodeName === 'MAIN')[0]!
    await card.act(() => propsOf(main).onKeyDown(event({ key: 'Escape', nativeEvent: { isComposing: true } })))
    expect(api.answer).not.toHaveBeenCalled()
    await card.act(() => propsOf(main).onKeyDown(event({ key: 'Escape' })))
    expect(api.answer).toHaveBeenCalledWith(false)
  })

  it('names the proxy, and warns of nothing on a private connection', async () => {
    const data = { kind: 'sign-in', host: 'proxy.lan:3128', proxy: true, insecure: false, wrong: false } as const
    const text = (await mount(<SignInCard data={data} />)).container.textContent
    expect(text).toContain('Sign in to the proxy proxy.lan:3128')
    expect(text).not.toContain('Wrong')
    expect(text).not.toContain('without protection')
  })

  it('clips a long field name and keeps the whole site', async () => {
    const data = { kind: 'secret', client: 'codex', site: 'login.example.com', field: `${'a'.repeat(59)}😀${'b'.repeat(300)}`, label: 'Token' } as const
    expect((await rows(<SecretCard data={data} />))[0]).toBe(`${'a'.repeat(59)}😀... on login.example.com`)
  })
})
