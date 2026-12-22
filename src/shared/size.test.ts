import { describe, expect, it } from 'vitest'
import { formatBytes } from './size'

describe('formatBytes', () => {
  it('writes small counts in bytes', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1023)).toBe('1023 B')
  })

  it('moves to the next unit at 1024 and drops a trailing .0', () => {
    expect(formatBytes(1024)).toBe('1 KB')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(1024 ** 2 - 1)).toBe('1 MB')
  })

  it('rounds to a whole number from 10 up', () => {
    expect(formatBytes(25 * 1024 * 1024)).toBe('25 MB')
    expect(formatBytes(12.4 * 1024)).toBe('12 KB')
  })

  it('stops at GB', () => {
    expect(formatBytes(3 * 1024 ** 3)).toBe('3 GB')
    expect(formatBytes(2048 * 1024 ** 3)).toBe('2048 GB')
  })
})
