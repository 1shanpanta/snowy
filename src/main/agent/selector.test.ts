import { describe, expect, it } from 'vitest'
import { locate, targetLabel, type DomNode } from './selector'

describe('targetLabel', () => {
  it('names an element by role and name', () => {
    expect(targetLabel('button', { role: { value: 'button' }, name: { value: ' Buy\n now ' } })).toBe('button "Buy now"')
  })

  it('falls back to the tag for a plain or ignored node', () => {
    expect(targetLabel('div', { role: { value: 'generic' } })).toBe('<div>')
    expect(targetLabel('div', { ignored: true, role: { value: 'button' } })).toBe('<div>')
    expect(targetLabel('div', undefined)).toBe('<div>')
  })

  it('gives just the role when there is no name, and cuts a long name', () => {
    expect(targetLabel('input', { role: { value: 'textbox' } })).toBe('textbox')
    expect(targetLabel('a', { role: { value: 'link' }, name: { value: 'x'.repeat(100) } }, 10)).toBe('link "xxxxxxxxxx..."')
  })
})

let next = 1
const el = (localName: string, attributes: string[] = [], children: DomNode[] = []): DomNode => ({
  nodeType: 1,
  localName,
  backendNodeId: next++,
  attributes,
  children
})
const text = (): DomNode => ({ nodeType: 3, backendNodeId: next++ })
const doc = (...children: DomNode[]): DomNode => ({ nodeType: 9, backendNodeId: next++, children })

describe('locate', () => {
  it('numbers same-tag siblings with nth-of-type and skips text nodes', () => {
    const second = el('li')
    const root = doc(el('html', [], [el('body', [], [el('ul', [], [text(), el('li'), text(), second])])]))
    expect(locate(root, second.backendNodeId)?.selector).toBe('html > body > ul > li:nth-of-type(2)')
  })

  it('leaves out the number for an only child of its tag', () => {
    const only = el('main')
    const root = doc(el('html', [], [el('body', [], [only, el('footer')])]))
    expect(locate(root, only.backendNodeId)?.selector).toBe('html > body > main')
  })

  it('stops at the nearest unique id', () => {
    const button = el('button')
    const root = doc(el('html', [], [el('body', [], [el('div', ['id', 'checkout'], [el('form', [], [button])])])]))
    expect(locate(root, button.backendNodeId)).toEqual({ selector: '#checkout > form > button', tag: 'button' })
  })

  it('ignores an id that appears twice', () => {
    const a = el('p', ['id', 'dup'])
    const root = doc(el('html', [], [el('body', [], [a, el('p', ['id', 'dup'])])]))
    expect(locate(root, a.backendNodeId)?.selector).toBe('html > body > p:nth-of-type(1)')
  })

  it('ignores a generated id and a class name', () => {
    const a = el('p', ['id', 'item-123456', 'class', 'css-1x2y3z'])
    const root = doc(el('html', [], [el('body', [], [a])]))
    expect(locate(root, a.backendNodeId)?.selector).toBe('html > body > p')
  })

  it('uses a unique test id, and quotes it', () => {
    const a = el('div', ['data-testid', 'say "hi"'])
    const root = doc(el('html', [], [el('body', [], [a, el('div')])]))
    expect(locate(root, a.backendNodeId)?.selector).toBe('[data-testid="say \\"hi\\""]')
  })

  it('escapes a colon in a tag name, as in the <o:p> of pasted Word text', () => {
    const a = el('o:p')
    const root = doc(el('html', [], [a]))
    expect(locate(root, a.backendNodeId)?.selector).toBe('html > o\\:p')
  })

  it('writes a newline in a test id as its hex code', () => {
    const a = el('div', ['data-testid', 'a\nb'])
    const root = doc(el('html', [], [a]))
    expect(locate(root, a.backendNodeId)?.selector).toBe('[data-testid="a\\a b"]')
  })

  it('returns null for a node that is not in the tree', () => {
    const root = doc(el('html', [], [el('body')]))
    expect(locate(root, 999_999)).toBeNull()
  })

  it('returns null when the node is a text node', () => {
    const t = text()
    const root = doc(el('html', [], [el('body', [], [t])]))
    expect(locate(root, t.backendNodeId)).toBeNull()
  })
})
