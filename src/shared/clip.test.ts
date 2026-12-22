import { describe, expect, it } from 'vitest'
import { clip } from './clip'

describe('clip', () => {
  it('leaves a short text as it is', () => {
    expect(clip('abc', 3, '...')).toBe('abc')
  })
  it('cuts a long text and says so', () => {
    expect(clip('abcd', 3, '...')).toBe('abc...')
  })
  it('drops the whole emoji when the cut falls inside it', () => {
    expect(clip('ab😀', 3)).toBe('ab')
    expect(clip('ab😀c', 4)).toBe('ab😀')
  })
})
