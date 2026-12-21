import { describe, expect, it } from 'vitest'
import { AgentSession, ResultLog } from './session'

describe('AgentSession', () => {
  it('allows only tabs in its scope', () => {
    const session = new AgentSession('s1', 'claude', new Set(['work']))
    session.scope.add('tab-a')
    expect(session.allows('tab-a')).toBe(true)
    expect(session.allows('tab-b')).toBe(false)
  })
  it('gains a profile while connected, without touching the set it was made from', () => {
    const granted = new Set(['work'])
    const session = new AgentSession('s1', 'claude', granted)
    session.addProfile('play')
    expect([...session.profiles]).toEqual(['work', 'play'])
    expect([...granted]).toEqual(['work'])
  })
})

describe('ResultLog', () => {
  it('returns a stored result by action ID', () => {
    const log = new ResultLog()
    log.put('a1', { url: 'x' })
    expect(log.get('a1')).toEqual({ found: true, result: { url: 'x' } })
  })
  it('reports an unknown action as not found', () => {
    expect(new ResultLog().get('nope')).toEqual({ found: false })
  })
  it('drops the oldest result past the cap', () => {
    const log = new ResultLog(2)
    log.put('a', 1)
    log.put('b', 2)
    log.put('c', 3)
    expect(log.get('a').found).toBe(false)
    expect(log.get('c').found).toBe(true)
  })
})
