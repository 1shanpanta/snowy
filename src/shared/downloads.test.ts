import { expect, it } from 'vitest'
import { progressOf, sizeText, type DownloadEntry } from './downloads'

const entry = (patch: Partial<DownloadEntry>): DownloadEntry => ({
  id: 1, name: 'a.zip', state: 'running', received: 0, total: 0, by: null, canRetry: false, ...patch
})

it.each([
  ['part of a known size, in the unit of the whole', { received: 12_000_000, total: 80_000_000 }, '12 of 80 MB'],
  ['a small part of a large file', { received: 400_000, total: 2_500_000_000 }, '0 of 2.5 GB'],
  ['an unknown size', { received: 1500 }, '1.5 KB'],
  ['a whole file', { state: 'done' as const, received: 999, total: 999 }, '999 bytes'],
  ['nothing yet', {}, '0 bytes']
])('shows %s', (_name, patch, text) => {
  expect(sizeText(entry(patch))).toBe(text)
})

it('counts only running downloads with a size for the progress', () => {
  const list = [
    entry({ received: 10, total: 100 }),
    entry({ received: 50, total: 300 }),
    entry({ received: 999 }),
    entry({ state: 'paused', received: 1, total: 1 })
  ]
  expect(progressOf(list)).toBe(0.15)
  expect(progressOf(list.slice(2))).toBeNull()
})
