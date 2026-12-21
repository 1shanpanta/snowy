import { describe, expect, it } from 'vitest'
import { AttachmentStore, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS } from './attachments'

describe('AttachmentStore', () => {
  it('keeps each client apart', () => {
    const store = new AttachmentStore()
    store.add('a-agent', { path: '/r/one.txt', size: 1 })
    expect(store.list('a-agent').map((f) => f.name)).toEqual(['one.txt'])
    expect(store.list('b-agent')).toEqual([])
    expect(store.find('b-agent', 'one.txt')).toBeUndefined()
  })

  it('names two files with the same name apart', () => {
    const store = new AttachmentStore()
    store.add('a', { path: '/x/report.pdf', size: 1 })
    store.add('a', { path: '/y/report.pdf', size: 2 })
    expect(store.list('a').map((f) => f.name)).toEqual(['report.pdf', 'report (2).pdf'])
    expect(store.find('a', 'report (2).pdf')?.path).toBe('/y/report.pdf')
  })

  it('attaching the same path twice adds no second entry', () => {
    const store = new AttachmentStore()
    store.add('a', { path: '/x/a.txt', size: 1 })
    store.add('a', { path: '/x/a.txt', size: 5 })
    expect(store.list('a')).toEqual([{ name: 'a.txt', path: '/x/a.txt', size: 5 }])
  })

  it('refuses a file over the size cap and accepts one at the cap', () => {
    const store = new AttachmentStore()
    expect(store.add('a', { path: '/x/big.bin', size: MAX_ATTACHMENT_BYTES + 1 }).ok).toBe(false)
    expect(store.add('a', { path: '/x/edge.bin', size: MAX_ATTACHMENT_BYTES }).ok).toBe(true)
    expect(store.list('a').map((f) => f.name)).toEqual(['edge.bin'])
  })

  it('refuses the file after the cap, but still accepts a path it already holds', () => {
    const store = new AttachmentStore()
    for (let i = 0; i < MAX_ATTACHMENTS; i++) store.add('a', { path: `/x/f${i}.txt`, size: 1 })
    expect(store.add('a', { path: '/x/extra.txt', size: 1 }).ok).toBe(false)
    expect(store.add('a', { path: '/x/f0.txt', size: 2 }).ok).toBe(true)
    expect(store.list('a')).toHaveLength(MAX_ATTACHMENTS)
    expect(store.add('other', { path: '/x/extra.txt', size: 1 }).ok).toBe(true)
  })

  it('clears one client or all of them', () => {
    const store = new AttachmentStore()
    store.add('a', { path: '/x/1.txt', size: 1 })
    store.add('b', { path: '/x/2.txt', size: 1 })
    store.clear('a')
    expect(store.list('a')).toEqual([])
    expect(store.list('b')).toHaveLength(1)
    store.clear()
    expect(store.list('b')).toEqual([])
  })

  it('returns copies, so a caller cannot change what is stored', () => {
    const store = new AttachmentStore()
    store.add('a', { path: '/x/1.txt', size: 1 })
    store.list('a')[0]!.path = '/etc/passwd'
    expect(store.find('a', '1.txt')?.path).toBe('/x/1.txt')
  })
})
