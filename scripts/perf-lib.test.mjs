import { describe, expect, it } from 'vitest'
import { checkBudgets, formatTable, median } from './perf-lib.mjs'

describe('median', () => {
  it('takes the middle of an odd list, however it is ordered', () => {
    expect(median([9, 1, 5, 100, 3])).toBe(5)
  })
  it('averages the two middle values of an even list', () => {
    expect(median([4, 1, 3, 2])).toBe(2.5)
  })
  it('does not reorder the input', () => {
    const values = [3, 1, 2]
    median(values)
    expect(values).toEqual([3, 1, 2])
  })
  it('throws on an empty list', () => {
    expect(() => median([])).toThrow('at least one')
  })
})

describe('checkBudgets', () => {
  it('judges the median, so one slow run does not fail the check', () => {
    const rows = checkBudgets({ start: [100, 110, 5000, 105, 95] }, { start: 200 })
    expect(rows).toEqual([{ name: 'start', median: 105, budget: 200, ok: true }])
  })
  it('fails when the median is over, and passes on equal', () => {
    const rows = checkBudgets({ a: [300, 310, 320], b: [200, 200, 200] }, { a: 250, b: 200 })
    expect(rows.map((row) => row.ok)).toEqual([false, true])
  })
  it('throws on a measure without a budget', () => {
    expect(() => checkBudgets({ a: [1] }, {})).toThrow('No budget for "a"')
  })
  it('throws on a budget without a measure', () => {
    expect(() => checkBudgets({}, { a: 1 })).toThrow('Budget "a" has no measure')
  })
})

describe('formatTable', () => {
  it('names the failing row and keeps the columns aligned', () => {
    const text = formatTable([
      { name: 'start', median: 812.4, budget: 2500, ok: true },
      { name: 'screenshot', median: 900, budget: 800, ok: false }
    ])
    const lines = text.split('\n')
    expect(lines[3]).toContain('OVER BUDGET')
    expect(lines[2]).not.toContain('OVER BUDGET')
    expect(lines[2]).toContain('812 ms')
    const column = lines[0].indexOf('median')
    expect(lines[2].indexOf('812 ms')).toBe(column)
    expect(lines[3].indexOf('900 ms')).toBe(column)
  })
})
