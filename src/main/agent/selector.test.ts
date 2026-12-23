import { describe, expect, it } from 'vitest'
import { isSimpleSelector, locate, targetLabel, type DomNode } from './selector'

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

  it('makes only selectors that a screenshot takes', () => {
    const value = 'say "hi" \\ now\n:has(x) é'
    for (const name of ['id', 'data-testid', 'data-test', 'data-cy']) {
      const a = el('my-élément:x.y', [name, name === 'id' ? 'buy_now-2' : value])
      const root = doc(el('html', [], [el('body', [], [a, el('my-élément:x.y')])]))
      const { selector } = locate(root, a.backendNodeId)!
      expect([selector, isSimpleSelector(selector)]).toEqual([selector, true])
    }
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

describe('isSimpleSelector', () => {
  it.each([
    'button',
    '*',
    '#buy',
    '.card.wide > h2 + p ~ a, main li',
    'ul > li:nth-child(2) a:nth-of-type(3)',
    'div:nth-of-type(2) > o\\:p',
    '#\\31 23',
    '.sm\\:flex',
    '[data-testid="buy \\"now\\""]',
    '[data-test="a\\\\b"] > [data-cy="line\\a two"]',
    '[id="x"][class="a b"][role="tab"][aria-label="Close, now"][name="q"][type="text"]',
    '[data-testid]'
  ])('allows %s', (selector) => expect(isSimpleSelector(selector)).toBe(true))

  it.each([
    '[value="x"]',
    '[value^="a"]',
    '[name^="a"]',
    '[id*="a"]',
    '[type="a" i]',
    '[href="x"]',
    'form:has(input)',
    ':is(input)',
    'input:not(.a)',
    'input:checked',
    'li:nth-child(2n+1)',
    'li:nth-child(1 of .a)',
    '::before',
    ':h\\61s(a)',
    '[v\\61lue="a"]',
    'a\n{}',
    ''
  ])('refuses %s', (selector) => expect(isSimpleSelector(selector)).toBe(false))

  it('answers fast on a long run of escapes', () => {
    const start = Date.now()
    expect(isSimpleSelector('\\aaaaaa '.repeat(120) + ':')).toBe(false)
    expect(isSimpleSelector('\\aaaaaa'.repeat(140) + ':')).toBe(false)
    expect(Date.now() - start).toBeLessThan(500)
  })
})
