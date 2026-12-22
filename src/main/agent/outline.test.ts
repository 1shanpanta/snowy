import { describe, expect, it } from 'vitest'
import { findInOutline, outlineFromAx, type AxNode } from './outline'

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
  it('stops at the limit', () => {
    const many = Array.from({ length: 10 }, (_, n) => node('link', `L${n}`, n + 1))
    expect(outlineFromAx(many, 3)).toHaveLength(3)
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
