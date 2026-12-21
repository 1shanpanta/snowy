import { describe, expect, it } from 'vitest'
import { lineSplitter } from './socket'

describe('lineSplitter', () => {
  it('joins a message split across chunks', () => {
    const lines: string[] = []
    const feed = lineSplitter((line) => lines.push(line))
    feed('{"a":')
    feed('1}\n{"b":2}\n')
    expect(lines).toEqual(['{"a":1}', '{"b":2}'])
  })
  it('waits for the newline before it emits', () => {
    const lines: string[] = []
    lineSplitter((line) => lines.push(line))('{"a":1}')
    expect(lines).toEqual([])
  })
  it('throws on a line that never ends', () => {
    const feed = lineSplitter(() => undefined)
    expect(() => feed('x'.repeat(1_000_001))).toThrow('too long')
  })
})
