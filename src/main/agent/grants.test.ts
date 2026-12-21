import { describe, expect, it } from 'vitest'
import { CLIENT_NAME, GrantStore } from './grants'

const HOUR = 3_600_000

describe('GrantStore', () => {
  it('accepts the key it issued', () => {
    const store = new GrantStore()
    const key = store.create('claude', ['work'], HOUR, 1000)
    expect(store.verify('claude', key, 2000)?.profiles).toEqual(['work'])
  })
  it('rejects a wrong key and an unknown client', () => {
    const store = new GrantStore()
    store.create('claude', ['work'], HOUR, 1000)
    expect(store.verify('claude', 'wrong', 2000)).toBeNull()
    expect(store.verify('codex', 'wrong', 2000)).toBeNull()
  })
  it('rejects a key after it expires', () => {
    const store = new GrantStore()
    const key = store.create('claude', ['work'], HOUR, 1000)
    expect(store.verify('claude', key, 1000 + HOUR)).toBeNull()
  })
  it('does not keep the key itself', () => {
    const store = new GrantStore()
    const key = store.create('claude', ['work'], HOUR)
    expect(JSON.stringify(store.list())).not.toContain(key)
  })
  it('revokes a grant', () => {
    const store = new GrantStore()
    const key = store.create('claude', ['work'], HOUR, 1000)
    store.revoke('claude')
    expect(store.verify('claude', key, 2000)).toBeNull()
  })
  it('adds a space and keeps the key and the expiry', () => {
    const store = new GrantStore()
    const key = store.create('claude', ['work'], HOUR, 1000)
    expect(store.addProfile('claude', 'play', 2000)).toBe(true)
    expect(store.addProfile('claude', 'play', 2000)).toBe(true)
    expect(store.verify('claude', key, 2000)).toMatchObject({ profiles: ['work', 'play'], expiresAt: 1000 + HOUR })
  })
  it('adds no space to an unknown client or an expired grant', () => {
    const store = new GrantStore()
    store.create('claude', ['work'], HOUR, 1000)
    expect(store.addProfile('codex', 'play', 2000)).toBe(false)
    expect(store.addProfile('claude', 'play', 1000 + HOUR)).toBe(false)
    expect(store.list()[0]?.profiles).toEqual(['work'])
  })
  it('replaces an older key when the client connects again', () => {
    const store = new GrantStore()
    const first = store.create('claude', ['work'], HOUR, 1000)
    store.create('claude', ['work'], HOUR, 1000)
    expect(store.verify('claude', first, 2000)).toBeNull()
  })
})

describe('CLIENT_NAME', () => {
  it('allows short lowercase names', () => {
    expect(CLIENT_NAME.test('claude-code')).toBe(true)
  })
  it('rejects spaces, uppercase and path characters', () => {
    for (const bad of ['Claude', 'a b', '../x', '', '-x']) expect(CLIENT_NAME.test(bad)).toBe(false)
  })
})
