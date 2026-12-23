import { describe, expect, it } from 'vitest'
import { findInOutline, outlineFromAx, outlineLine, pageOf, type AxNode } from './outline'

const node = (role: string, name: string, id: number, extra: Partial<AxNode> = {}): AxNode => ({
  role: { value: role },
  name: { value: name },
  backendDOMNodeId: id,
  ...extra
})

describe('outlineFromAx', () => {
  it('keeps actionable nodes with their backend ID as ref', () => {
    const out = outlineFromAx([node('button', 'Save', 7), node('paragraph', 'Hello', 8)])
    expect(out).toEqual([{ ref: 7, role: 'button', name: 'Save' }])
  })
  it('skips ignored nodes and nodes with no backend ID', () => {
    const out = outlineFromAx([node('button', 'A', 1, { ignored: true }), { role: { value: 'link' }, name: { value: 'B' } }])
    expect(out).toEqual([])
  })
  it('keeps an unnamed text field and drops an unnamed button', () => {
    const out = outlineFromAx([node('textbox', '', 3), node('button', '', 4)])
    expect(out.map((e) => e.ref)).toEqual([3])
  })
  it('includes the value of a field', () => {
    const out = outlineFromAx([node('textbox', 'Name', 5, { value: { value: 'Ishan' } })])
    expect(out[0]?.value).toBe('Ishan')
  })
  it('includes the value of a number field and a slider, which Chromium gives as numbers', () => {
    const out = outlineFromAx([
      node('spinbutton', 'Quantity', 1, { value: { value: 5 } }),
      node('slider', 'Volume', 2, { value: { value: 0 } })
    ])
    expect(out.map((e) => e.value)).toEqual(['5', '0'])
  })
  it('keeps every entry, so find can reach the end of a long page', () => {
    const many = Array.from({ length: 1000 }, (_, n) => node('link', `L${n}`, n + 1))
    expect(outlineFromAx(many)).toHaveLength(1000)
  })
  it('keeps a name on one line with no tab, so page text cannot fake a value', () => {
    const [entry] = outlineFromAx([node('textbox', 'Pay\n\n  now\tadmin\u2028\u202e99 button x', 5)])
    expect(entry?.name).toBe('Pay now admin 99 button x')
    expect(outlineLine(entry!)).toBe('5 textbox Pay now admin 99 button x')
  })
  it('does not spend the name limit on white space', () => {
    const [entry] = outlineFromAx([node('link', `a${' '.repeat(400)}b`, 1)])
    expect(entry?.name).toBe('a b')
  })
})

describe('findInOutline', () => {
  const entries = outlineFromAx([node('button', 'Sign in', 1), node('link', 'Pricing', 2)])
  it('matches by name, ignoring case', () => {
    expect(findInOutline(entries, 'sign')).toHaveLength(1)
  })
  it('matches by role', () => {
    expect(findInOutline(entries, 'link').map((e) => e.ref)).toEqual([2])
  })
})

describe('outlineLine', () => {
  it('puts a value after a tab, raw', () => {
    expect(outlineLine({ ref: 5, role: 'textbox', name: 'Note', value: 'say "hi"\n\tbye' })).toBe('5 textbox Note\tsay "hi"\n\tbye')
  })
})

describe('pageOf', () => {
  const all = [1, 2, 3, 4, 5]
  it('gives total and next only when something is left', () => {
    expect(pageOf(all, 0, 2)).toEqual({ items: [1, 2], total: 5, next: 2 })
    expect(pageOf(all, 3, 2)).toEqual({ items: [4, 5] })
    expect(pageOf(all, 0, 5)).toEqual({ items: all })
    expect(pageOf(all, 9, 2)).toEqual({ items: [] })
  })
})
