import { describe, expect, it, vi } from 'vitest'
import { QuestionBoard } from './questions'

const never = new AbortController().signal

function board(timeoutMs = 60_000) {
  const changes = vi.fn()
  let n = 0
  return { board: new QuestionBoard(changes, timeoutMs, () => `q${++n}`), changes }
}

describe('QuestionBoard', () => {
  it('returns the chosen option to the agent that asked', async () => {
    const { board: b } = board()
    const pending = b.ask('claude-code', 'Deploy now?', ['Yes', 'No'], never)
    expect(b.list()).toMatchObject([{ id: 'q1', client: 'claude-code', text: 'Deploy now?' }])
    expect(b.answer('q1', { kind: 'choice', text: 'Yes' })).toBe(true)
    await expect(pending).resolves.toEqual({ kind: 'choice', text: 'Yes' })
    expect(b.list()).toEqual([])
  })

  it('refuses a choice that is not one of the options', async () => {
    const { board: b } = board()
    void b.ask('a', 'Pick', ['One', 'Two'], never)
    expect(b.answer('q1', { kind: 'choice', text: 'Three' })).toBe(false)
    expect(b.list()).toHaveLength(1)
  })

  it('accepts typed text and cuts it at 2000 characters', async () => {
    const { board: b } = board()
    const pending = b.ask('a', 'Why?', [], never)
    b.answer('q1', { kind: 'typed', text: 'x'.repeat(5000) })
    expect((await pending).text).toHaveLength(2000)
  })

  it('settles with no answer after the timeout', async () => {
    vi.useFakeTimers()
    const { board: b } = board(1000)
    const pending = b.ask('a', 'Still there?', [], never)
    vi.advanceTimersByTime(1000)
    await expect(pending).resolves.toEqual({ kind: 'none', text: '' })
    expect(b.list()).toEqual([])
    vi.useRealTimers()
  })

  it('removes the question when the asking connection goes away', async () => {
    const { board: b } = board()
    const gone = new AbortController()
    const pending = b.ask('a', 'Hello?', [], gone.signal)
    gone.abort()
    await expect(pending).resolves.toEqual({ kind: 'none', text: '' })
    expect(b.list()).toEqual([])
  })

  it('allows 3 open questions per client and refuses the fourth', () => {
    const { board: b } = board()
    for (let i = 0; i < 3; i++) void b.ask('busy', `q${i}`, [], never)
    expect(() => b.ask('busy', 'one more', [], never)).toThrow('Too many open questions')
    expect(() => b.ask('other', 'fine', [], never)).not.toThrow()
  })

  it('drop ends the questions of one client and keeps the others', async () => {
    const { board: b } = board()
    const mine = b.ask('mine', 'a', [], never)
    void b.ask('theirs', 'b', [], never)
    b.drop('mine')
    await expect(mine).resolves.toEqual({ kind: 'none', text: '' })
    expect(b.list().map((q) => q.client)).toEqual(['theirs'])
  })

  it('takes only a choice for a request on a tab, and drops it by tab', async () => {
    const { board: b } = board()
    const pending = b.ask('a', 'Pay', ['Done'], never, { tabId: 't', timeoutMs: 1000 })
    void b.ask('a', 'other', [], never)
    expect(b.answer('q1', { kind: 'typed', text: 'Done' })).toBe(false)
    b.drop(undefined, 't')
    await expect(pending).resolves.toEqual({ kind: 'none', text: '' })
    expect(b.list().map((q) => q.id)).toEqual(['q2'])
  })

  it('tells the listener on every change, and answers only once', async () => {
    const { board: b, changes } = board()
    const pending = b.ask('a', 'x', ['ok'], never)
    expect(changes).toHaveBeenCalledTimes(1)
    expect(b.answer('q1', { kind: 'choice', text: 'ok' })).toBe(true)
    await pending
    expect(changes).toHaveBeenCalledTimes(2)
    expect(b.answer('q1', { kind: 'choice', text: 'ok' })).toBe(false)
  })
})
