import { describe, expect, it } from 'vitest'
import { WaitBoard } from './waits'

describe('WaitBoard', () => {
  it('shows a client as waiting from begin to end, and says so on each change', () => {
    let changes = 0
    const board = new WaitBoard(() => changes++)
    expect(board.kindOf('claude')).toBeNull()
    const wait = board.begin('claude', 'signin')
    expect(board.kindOf('claude')).toBe('signin')
    expect(board.kindOf('codex')).toBeNull()
    wait.end()
    expect(board.kindOf('claude')).toBeNull()
    expect(changes).toBe(2)
  })

  it('stays waiting until the last of two waits ends', () => {
    const board = new WaitBoard(() => undefined)
    const first = board.begin('claude', 'signin')
    const second = board.begin('claude', 'signin')
    first.end()
    expect(board.kindOf('claude')).toBe('signin')
    second.end()
    expect(board.kindOf('claude')).toBeNull()
  })

  it('releases every wait of one client and no other', () => {
    const board = new WaitBoard(() => undefined)
    const a = board.begin('claude', 'signin')
    const b = board.begin('claude', 'signin')
    const other = board.begin('codex', 'signin')
    expect(board.release('claude')).toBe(true)
    expect(a.released.aborted && b.released.aborted).toBe(true)
    expect(other.released.aborted).toBe(false)
  })

  it('releases nothing for a client that does not wait', () => {
    expect(new WaitBoard(() => undefined).release('claude')).toBe(false)
  })

  it('ignores a second end', () => {
    let changes = 0
    const board = new WaitBoard(() => changes++)
    const wait = board.begin('claude', 'signin')
    wait.end()
    wait.end()
    expect(changes).toBe(2)
  })
})
