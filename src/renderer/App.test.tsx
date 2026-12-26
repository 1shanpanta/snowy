import { beforeEach, describe, expect, it, vi } from 'vitest'
import { appState, byClass, byText, event, findAll, mount, propsOf, tab, type FakeNode } from './test-dom'
import type { AppState } from '../shared/types'

const navigate = vi.fn()
const setSidebar = vi.fn()
const resumeAgents = vi.fn()
const focusPage = vi.fn()
const findStep = vi.fn()
const closeFind = vi.fn()
const moveTab = vi.fn()
let publish: (state: AppState) => void

/** `state.ts` keeps the last state in the module, so each test loads the app fresh. */
async function openApp(state: AppState) {
  vi.resetModules()
  const none = () => () => undefined
  Object.assign(window, {
    snowy: {
      getState: async () => state, onState: (cb: typeof publish) => ((publish = cb), () => undefined), onNotice: none, navigate,
      commandState: async () => ({ kind: 'ready' }), setSidebar, resumeAgents, focusPage, findStep, closeFind, moveTab
    },
    snowyDevices: {
      list: async () => ({ devices: [], problems: [] }), watch: async () => null, onFrame: none, onFailure: none
    }
  })
  const { default: App } = await import('./App')
  return mount(<App />)
}
const addressForm = (root: FakeNode) => byClass(root, 'address')[0]!
const addressInput = (root: FakeNode) => findAll(addressForm(root), (n) => n.nodeName === 'INPUT')[0]!

beforeEach(() => vi.clearAllMocks())

describe('address bar', () => {
  const type = (text: string) => event({ target: { value: text } })

  it('keeps the text the user is typing when the page moves in the background', async () => {
    const page = await openApp(appState({}))
    await page.act(() => propsOf(addressInput(page.container)).onChange(type('github.com/el')))
    await page.act(() => publish(appState({ tabs: [tab({ url: 'https://example.com/next' })] })))
    expect(propsOf(addressInput(page.container)).value).toBe('github.com/el')
  })

  it('shows the new address after the typed text was used, and after a tab switch', async () => {
    const page = await openApp(appState({}))
    await page.act(() => propsOf(addressInput(page.container)).onChange(type('example.org')))
    await page.act(() => propsOf(addressForm(page.container)).onSubmit(event()))
    await page.act(() => publish(appState({ tabs: [tab({ url: 'https://example.org/' })] })))
    expect(propsOf(addressInput(page.container)).value).toBe('https://example.org/')
    await page.act(() => propsOf(addressInput(page.container)).onChange(type('half typed')))
    await page.act(() => publish(appState({ tabs: [tab({ id: 't2', url: 'https://other.example/' })], activeTabId: 't2' })))
    expect(propsOf(addressInput(page.container)).value).toBe('https://other.example/')
  })

  it('shows the address of the next page once the user left the field', async () => {
    const page = await openApp(appState({}))
    await page.act(() => propsOf(addressInput(page.container)).onChange(type('https://mybank.example')))
    await page.act(() => propsOf(addressInput(page.container)).onBlur(event()))
    await page.act(() => publish(appState({ tabs: [tab({ url: 'https://example.com/next' })] })))
    expect(propsOf(addressInput(page.container)).value).toBe('https://example.com/next')
  })

  it('shows the address of the next page after Point at Element took the field away', async () => {
    const page = await openApp(appState({}))
    await page.act(() => propsOf(addressInput(page.container)).onChange(type('mybank.example')))
    await page.act(() => publish(appState({ inspect: { phase: 'picking' } })))
    await page.act(() => publish(appState({})))
    await page.act(() => publish(appState({ tabs: [tab({ url: 'https://example.com/next' })] })))
    expect(propsOf(addressInput(page.container)).value).toBe('https://example.com/next')
  })

  it('Enter on the shown address of a local file loads that file again', async () => {
    const url = 'file:///tmp/notes/plan%20%231.html'
    const page = await openApp(appState({ tabs: [tab({ url })] }))
    expect(propsOf(addressInput(page.container)).value).toBe('/tmp/notes/plan #1.html')
    await page.act(() => propsOf(addressForm(page.container)).onSubmit(event()))
    expect(navigate).toHaveBeenCalledWith('t1', url)
  })
})

it('keeps a half-typed answer while the user looks at a tab', async () => {
  const home = appState({ home: true, questions: [{ id: 'q1', client: 'bot', text: 'Which?', options: [], askedAt: 0 }] })
  const page = await openApp(home)
  const field = () => findAll(byClass(page.container, 'question')[0]!, (n) => n.nodeName === 'INPUT')[0]!
  await page.act(() => propsOf(field()).onChange(event({ target: { value: 'the first' } })))
  await page.act(() => publish({ ...home, home: false }))
  await page.act(() => publish(home))
  expect(propsOf(field()).value).toBe('the first')
})

describe('the current space', () => {
  it('with no tab open, is the one main reports and not the first', async () => {
    const reopen = vi.fn()
    const profiles = [{ id: 'personal', name: 'Personal' }, { id: 'work', name: 'Work' }]
    const page = await openApp(appState({ tabs: [], activeTabId: null, activeProfileId: 'work', closedCount: { work: 2 }, profiles }))
    Object.assign(window.snowy, { reopen })
    await page.act(() => propsOf(byText(page.container, 'button', 'Reopen')).onClick(event()))
    expect(reopen).toHaveBeenCalledWith('work', 5)
  })
})

describe('tab icon', () => {
  const icons = (root: FakeNode) => findAll(byClass(root, 'tab')[0]!, (n) => n.nodeName === 'IMG')

  it('gives way to the globe when it does not load, until the tab has another one', async () => {
    const page = await openApp(appState({ tabs: [tab({ favicon: 'http://localhost:3000/favicon.ico' })] }))
    await page.act(() => propsOf(icons(page.container)[0]!).onError(event()))
    expect(icons(page.container)).toHaveLength(0)
    await page.act(() => publish(appState({ tabs: [tab({ favicon: 'https://example.com/icon.png' })] })))
    expect(icons(page.container)).toHaveLength(1)
  })
})

describe('sidebar', () => {
  const button = (root: FakeNode, label: string) => findAll(root, (n) => n.getAttribute('aria-label') === label)[0]
  const resumes = (root: FakeNode) => findAll(root, (n) => n.nodeName === 'BUTTON' && n.textContent === 'Resume')
  const questions = [{ id: 'q1', client: 'bot', text: 'Which one?', options: [], askedAt: 0 }]

  it('shown, has the hide button, and the toolbar adds nothing', async () => {
    const page = await openApp(appState({ agentsStopped: true, questions }))
    await page.act(() => propsOf(button(page.container, 'Hide sidebar')).onClick(event()))
    expect(setSidebar).toHaveBeenCalledWith(false)
    expect(button(page.container, 'Show sidebar')).toBeUndefined()
    expect(resumes(byClass(page.container, 'toolbar')[0]!)).toHaveLength(0)
  })

  it('hidden, the toolbar shows it again, counts the questions and resumes the agents', async () => {
    const page = await openApp(appState({ sidebar: false, agentsStopped: true, questions }))
    expect(byClass(page.container, 'app')[0]!.getAttribute('class')).toBe('app no-sidebar')
    const toolbar = byClass(page.container, 'toolbar')[0]!
    const show = button(toolbar, 'Show sidebar')!
    expect(show.textContent).toBe('1')
    await page.act(() => propsOf(show).onClick(event()))
    expect(setSidebar).toHaveBeenCalledWith(true)
    await page.act(() => propsOf(resumes(toolbar)[0]!).onClick(event()))
    expect(resumeAgents).toHaveBeenCalled()
  })

  it.each([
    ['a field in it', 'sidebar', 1],
    ['the address field', 'address', 0]
  ])('hiding with the keyboard in %s gives the page the keyboard only for the sidebar', async (_name, where, calls) => {
    const page = await openApp(appState({}))
    findAll(byClass(page.container, where)[0]!, (n) => n.nodeName === 'INPUT' || n.nodeName === 'BUTTON')[0]!.focus()
    await page.act(() => publish(appState({ sidebar: false })))
    expect(focusPage).toHaveBeenCalledTimes(calls)
  })
})

describe('toolbar buttons', () => {
  it('Point is off while the Devices panel covers the page', async () => {
    const page = await openApp(appState({ devices: true }))
    expect(propsOf(byText(page.container, 'button', 'Point')).disabled).toBe(true)
  })

  it.each([
    ['agent', 'Take over'],
    ['user', 'Hand back']
  ] as const)('with %s in control, shows %s', async (control, label) => {
    const toggleTakeover = vi.fn()
    const page = await openApp(appState({ control }))
    Object.assign(window.snowy, { toggleTakeover })
    await page.act(() => propsOf(byText(page.container, 'button', label)).onClick(event()))
    expect(toggleTakeover).toHaveBeenCalled()
  })

  it('has no take over button with no agent on the tab', async () => {
    const page = await openApp(appState({}))
    expect(page.container.textContent).not.toContain('Take over')
  })

  it('Record is off for a sleeping tab, which has no page to record', async () => {
    const page = await openApp(appState({ home: true, tabs: [tab({ sleeping: true })] }))
    expect(propsOf(byClass(page.container, 'record')[0]!).disabled).toBe(true)
  })
})

describe('find bar', () => {
  it('takes the place of the address field, shows the count and reads Enter, Shift+Enter and Esc', async () => {
    const page = await openApp(appState({ find: { at: 2, of: 5, opened: 1 } }))
    expect(byClass(page.container, 'find-count')[0]!.textContent).toBe('2 of 5')
    const key = (key: string, shiftKey = false) => page.act(() => propsOf(addressInput(page.container)).onKeyDown(event({ key, shiftKey })))
    await key('Enter')
    await key('Enter', true)
    await key('Escape')
    expect(findStep.mock.calls).toEqual([[true], [false]])
    expect(closeFind).toHaveBeenCalledOnce()
    await page.act(() => publish(appState({ find: { at: 0, of: 0, opened: 1 } })))
    expect(byClass(page.container, 'find-count')[0]!.textContent).toBe('No matches')
    await page.act(() => publish(appState({})))
    expect(propsOf(addressInput(page.container)).value).toBe('https://example.com/')
  })
})

describe('pinned tabs', () => {
  const pins = [
    tab({ id: 'p1', title: 'Mail', pinned: true, favicon: 'https://mail.example/i.png', sleeping: true }),
    tab({ id: 'p2', title: '', url: 'https://docs.example/', pinned: true, audible: true })
  ]
  const open = () => openApp(appState({ tabs: [...pins, tab({ id: 't1', title: 'Loose' })] }))
  const buttons = (root: FakeNode) => byClass(root, 'pin')

  it('stand as named icons above the groups, and not in the list', async () => {
    const page = await open()
    expect(buttons(page.container).map((node) => [node.getAttribute('aria-label'), node.getAttribute('title')])).toEqual([
      ['Mail', 'Mail'],
      ['https://docs.example/', 'https://docs.example/']
    ])
    expect(byClass(page.container, 'tab').map((node) => node.textContent)).toEqual(['Loose'])
    const tree = byClass(page.container, 'tree')[0]!
    const order = findAll(tree, (n) => ['pins', 'group'].includes(n.getAttribute('class') ?? ''))
    expect(order.map((node) => node.getAttribute('class'))).toEqual(['pins', 'group'])
  })

  it('leave no heading over a group that holds only them, but Main keeps its own', async () => {
    const groups = ['main', 'done', 'new'].map((id) => ({ id: `personal-${id}`, profileId: 'personal', name: id }))
    const tabs = ['personal-main', 'personal-done'].map((groupId) => tab({ id: groupId, groupId, pinned: true }))
    const page = await openApp(appState({ groups, tabs }))
    expect(byClass(page.container, 'group-name').map((node) => node.textContent)).toEqual(['main', 'new'])
  })

  it('keep the icon of a sleeping tab, and fall back to the globe when it does not load', async () => {
    const page = await open()
    const images = () => findAll(buttons(page.container)[0]!, (n) => n.nodeName === 'IMG')
    expect(images()).toHaveLength(1)
    await page.act(() => propsOf(images()[0]!).onError(event()))
    expect(images()).toHaveLength(0)
    expect(findAll(buttons(page.container)[0]!, (n) => n.nodeName === 'SVG')).toHaveLength(1)
  })

  it('activate on click, open the tab menu on right-click, and mute from the corner', async () => {
    const page = await open()
    const [activate, tabMenu, setTabMuted] = [vi.fn(), vi.fn(), vi.fn()]
    Object.assign(window.snowy, { activate, tabMenu, setTabMuted })
    await page.act(() => propsOf(buttons(page.container)[0]!).onClick(event()))
    await page.act(() => propsOf(buttons(page.container)[1]!).onContextMenu(event()))
    await page.act(() => propsOf(byClass(page.container, 'pin-sound')[0]!).onClick(event()))
    expect([activate.mock.calls, tabMenu.mock.calls, setTabMuted.mock.calls]).toEqual([[['p1']], [['p2']], [['p2', true]]])
  })

  it('drag left or right of another icon', async () => {
    const page = await open()
    const slot = (n: number) => byClass(page.container, 'pin-slot')[n]!
    const drag = (x: number) =>
      event({
        clientX: x,
        currentTarget: { getBoundingClientRect: () => ({ left: 100, width: 40, top: 0, height: 34 }) },
        dataTransfer: { setData: vi.fn() }
      })
    await page.act(() => propsOf(slot(1)).onDragStart(drag(0)))
    await page.act(() => propsOf(slot(0)).onDragOver(drag(105)))
    expect(propsOf(slot(0)).className).toBe('pin-slot above')
    await page.act(() => propsOf(slot(0)).onDrop(drag(105)))
    expect(moveTab).toHaveBeenLastCalledWith('p2', 'p1')
    await page.act(() => propsOf(slot(0)).onDragStart(drag(0)))
    await page.act(() => propsOf(slot(1)).onDragOver(drag(135)))
    await page.act(() => propsOf(slot(1)).onDrop(drag(135)))
    expect(moveTab).toHaveBeenLastCalledWith('p1', null)
  })
})

describe('dragging a tab', () => {
  const groups = [
    { id: 'personal-main', profileId: 'personal', name: 'Main' },
    { id: 'g2', profileId: 'personal', name: 'Agent: bot' }
  ]
  const tabs = [...['a', 'b', 'c'].map((id) => tab({ id, title: id })), tab({ id: 'x', title: 'x', groupId: 'g2' })]
  const drag = (y = 0) =>
    event({
      clientY: y,
      currentTarget: { getBoundingClientRect: () => ({ top: 100, height: 30 }) },
      dataTransfer: { setData: vi.fn() },
      preventDefault: vi.fn()
    })
  async function open() {
    const page = await openApp(appState({ groups, tabs }))
    const slot = (id: string) => byClass(page.container, 'tab-slot').find((node) => node.textContent.includes(id))!
    const run = async (id: string, name: string, e = drag()) => {
      await page.act(() => propsOf(slot(id))[name](e))
      return e
    }
    return { slot, run }
  }

  it('drops above or below the tab under the pointer, and shows the place with a line', async () => {
    const { slot, run } = await open()
    await run('a', 'onDragStart')
    await run('b', 'onDragOver', drag(120))
    expect(propsOf(slot('b')).className).toBe('tab-slot below')
    await run('b', 'onDrop')
    expect(moveTab).toHaveBeenLastCalledWith('a', 'c')
    await run('c', 'onDragStart')
    await run('a', 'onDragOver', drag(105))
    expect(propsOf(slot('a')).className).toBe('tab-slot above')
    await run('a', 'onDrop')
    expect(moveTab).toHaveBeenLastCalledWith('c', 'a')
    await run('a', 'onDragStart')
    await run('c', 'onDragOver', drag(120))
    await run('c', 'onDrop')
    expect(moveTab).toHaveBeenLastCalledWith('a', null)
    expect(propsOf(slot('c')).className).toBe('tab-slot')
  })

  it('takes no tab of another group, and gives a web page no title and no address', async () => {
    const { run } = await open()
    const start = await run('a', 'onDragStart')
    expect(start.dataTransfer.setData.mock.calls).toEqual([['application/x-snowy-tab', '']])
    const over = await run('x', 'onDragOver', drag(105))
    expect(over.preventDefault).not.toHaveBeenCalled()
    await run('x', 'onDrop')
    expect(moveTab).not.toHaveBeenCalled()
  })
})
