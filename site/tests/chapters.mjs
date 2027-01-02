import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chapterAt, chapterCenter } from '../src/scripts/chapters.ts'

test('scrolling beyond the tour leaves the first or last capture visible', () => {
  assert.equal(chapterAt(-300, 900, 3), 0)
  assert.equal(chapterAt(900, 900, 3), 2)
  assert.equal(chapterAt(2200, 900, 3), 2)
})

test('a chapter button lands within its chapter after scroll rounding', () => {
  for (const step of [0, 1, 2]) {
    const offset = Math.round(chapterCenter(step, 1217, 3))
    assert.equal(chapterAt(offset, 1217, 3), step)
  }
})
