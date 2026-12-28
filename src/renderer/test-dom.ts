/**
 * The smallest document react-dom/client can render into, for the renderer tests. It has no layout and
 * no event dispatch: a test calls the handler that React attached to a node, inside `act`.
 */
import type { ReactNode } from 'react'
import { DEFAULT_LOOK } from '../shared/look'
import type { AppState, Tab } from '../shared/types'

export const tab = (patch: Partial<Tab> = {}): Tab => ({
  id: 't1', profileId: 'personal', groupId: 'personal-main', url: 'https://example.com/', title: 'Tab', favicon: null,
  sleeping: false, loading: false, pinned: false, owner: null, audible: false, muted: false, source: null, ...patch
})

/** One space with one tab in front, and nothing else going on. */
export const appState = (patch: Partial<AppState> = {}): AppState => ({
  profiles: [{ id: 'personal', name: 'Personal' }], groups: [{ id: 'personal-main', profileId: 'personal', name: 'Main' }],
  tabs: [tab()], activeTabId: 't1', closedCount: {}, agentsStopped: false, update: null, home: false, activeProfileId: 'personal', inspect: { phase: 'off' }, find: null, bookmarked: false, zoom: 100, addressFocus: 0, historyAsked: 0, problem: null, connection: null,
  devices: false, sidebar: true, look: DEFAULT_LOOK, agents: [], questions: [], toast: null, mentions: [], recipeRuns: [], activity: 0, recording: null, control: null, history: { back: false, forward: false }, ...patch
})

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

export class FakeNode {
  childNodes: FakeNode[] = []
  parentNode: FakeNode | null = null
  ownerDocument: Any = null
  nodeValue: string | null = null
  nodeType: number
  nodeName: string
  constructor(nodeType: number, nodeName: string) {
    this.nodeType = nodeType
    this.nodeName = nodeName
  }
  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null
  }
  get lastChild(): FakeNode | null {
    return this.childNodes.at(-1) ?? null
  }
  get nextSibling(): FakeNode | null {
    const all = this.parentNode?.childNodes ?? []
    return all[all.indexOf(this) + 1] ?? null
  }
  appendChild(node: FakeNode) {
    return this.insertBefore(node, null)
  }
  insertBefore(node: FakeNode, before: FakeNode | null) {
    node.parentNode?.removeChild(node)
    const at = before ? this.childNodes.indexOf(before) : this.childNodes.length
    this.childNodes.splice(at, 0, node)
    node.parentNode = this
    return node
  }
  removeChild(node: FakeNode) {
    this.childNodes = this.childNodes.filter((child) => child !== node)
    node.parentNode = null
    return node
  }
  get textContent(): string {
    return this.nodeType === 3 ? (this.nodeValue ?? '') : this.childNodes.map((child) => child.textContent).join('')
  }
  set textContent(text: string) {
    this.childNodes = []
    if (text) this.appendChild(this.ownerDocument.createTextNode(text))
  }
  addEventListener() {}
  removeEventListener() {}
  contains(node: FakeNode | null): boolean {
    return node === this || this.childNodes.some((child) => child.contains(node))
  }
}

export class FakeElement extends FakeNode {
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  attributes = new Map<string, string>()
  style: Any = { setProperty() {} }
  scrolledIntoView = 0
  constructor(tag: string) {
    super(1, tag.toUpperCase())
  }
  get tagName() {
    return this.nodeName
  }
  get options() {
    return findAll(this, (node) => node.nodeName === 'OPTION')
  }
  setAttribute(name: string, value: unknown) {
    this.attributes.set(name, String(value))
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null
  }
  hasAttribute(name: string) {
    return this.attributes.has(name)
  }
  removeAttribute(name: string) {
    this.attributes.delete(name)
  }
  select() {}
  getBoundingClientRect() {
    return { left: 100, bottom: 40, width: 500 }
  }
  focus() {
    this.ownerDocument.activeElement = this
  }
  scrollIntoView() {
    this.scrolledIntoView++
  }
  requestVideoFrameCallback() {
    return 1
  }
  cancelVideoFrameCallback() {}
}

function makeDocument(): Any {
  const doc: Any = new FakeNode(9, '#document')
  const own = (node: Any) => Object.assign(node, { ownerDocument: doc })
  doc.createElement = (tag: string) => own(new FakeElement(tag))
  doc.createElementNS = (_ns: string, tag: string) => own(new FakeElement(tag))
  doc.createTextNode = (text: string) => own(Object.assign(new FakeNode(3, '#text'), { nodeValue: text }))
  doc.querySelector = () => null
  doc.hasFocus = () => true
  doc.documentElement = doc.appendChild(doc.createElement('html'))
  doc.head = doc.documentElement.appendChild(doc.createElement('head'))
  doc.body = doc.documentElement.appendChild(doc.createElement('body'))
  doc.activeElement = doc.body
  return doc
}

const g = globalThis as Any
g.IS_REACT_ACT_ENVIRONMENT = true
g.document = makeDocument()
g.window = { document: g.document, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {}, getSelection: () => null }
g.document.defaultView = g.window
// Nothing has a size here, so nothing ever changes it.
g.ResizeObserver = class {
  observe() {}
  disconnect() {}
}

export function findAll(root: FakeNode, match: (node: FakeElement) => boolean): FakeElement[] {
  return root.childNodes.flatMap((child) => [
    ...(child instanceof FakeElement && match(child) ? [child] : []),
    ...findAll(child, match)
  ])
}

export const byText = (root: FakeNode, tag: string, text: string) =>
  findAll(root, (node) => node.nodeName === tag.toUpperCase() && node.textContent.includes(text))[0]!

export const byClass = (root: FakeNode, name: string) =>
  findAll(root, (node) => (node.getAttribute('class') ?? '').split(' ').includes(name))

/** The props React holds for a node now, handlers included. */
export const propsOf = (node: Any): Any => node[Object.keys(node).find((key) => key.startsWith('__reactProps$'))!]

/** An event object with what the handlers in this app read. */
export const event = (extra: object = {}): Any => ({
  preventDefault() {},
  stopPropagation() {},
  nativeEvent: { isComposing: false },
  ...extra
})

export async function mount(node: ReactNode) {
  const { createRoot } = await import('react-dom/client')
  const { act } = await import('react')
  const container: FakeElement = g.document.createElement('div')
  g.document.body.appendChild(container)
  const root = createRoot(container as Any)
  await act(async () => root.render(node))
  return {
    container,
    act: (work: () => unknown) => act(async () => void (await work())),
    render: (next: ReactNode) => act(async () => root.render(next))
  }
}
