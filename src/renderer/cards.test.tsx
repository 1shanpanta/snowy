import { describe, expect, it } from 'vitest'
import { findAll, mount } from './test-dom'
import SecretCard from './SecretCard'
import WriteCard from './WriteCard'

const rows = async (card: React.ReactNode) => findAll((await mount(card)).container, (n) => n.nodeName === 'DD').map((n) => n.textContent)

describe('approval cards', () => {
  const write = { kind: 'write', client: 'codex', what: 'Click "Send"', minutes: 10, guard: null, device: null, from: null } as const

  it('names the first sites and counts the others', async () => {
    const sites = ['a.example', 'b.example', 'c.example', 'd.example', 'e.example']
    expect((await rows(<WriteCard data={{ ...write, sites }} />))[2]).toBe('a.example, b.example, c.example and 2 more')
    expect((await rows(<WriteCard data={{ ...write, sites: sites.slice(0, 3) }} />))[2]).toBe('a.example, b.example, c.example')
  })

  it('shows a link with its long address last, and clipped', async () => {
    const link = `https://evil.example/?d=${'a'.repeat(600)}`
    const data = { ...write, what: link, sites: ['evil.example'], from: ['a.example', 'b.example', 'c.example', 'd.example'] }
    expect(await rows(<WriteCard data={data} />)).toEqual([
      'evil.example',
      'a.example, b.example, c.example and 1 more',
      'Open any link on evil.example for 10 minutes',
      `${link.slice(0, 500)}...`
    ])
    const text = (await mount(<WriteCard data={data} />)).container.textContent
    expect(text).toContain('codex wants to open a link')
    expect(text).toContain('This link can send what it read to evil.example.')
  })

  it('keeps the rows of a click', async () => {
    expect(await rows(<WriteCard data={{ ...write, sites: ['a.example'] }} />)).toEqual([
      'Click "Send"',
      'Click, type and upload in its own tabs for 10 minutes',
      'a.example'
    ])
  })

  it('clips a long field name and keeps the whole site', async () => {
    const data = { kind: 'secret', client: 'codex', site: 'login.example.com', field: `${'a'.repeat(59)}😀${'b'.repeat(300)}`, label: 'Token' } as const
    expect((await rows(<SecretCard data={data} />))[0]).toBe(`${'a'.repeat(59)}😀... on login.example.com`)
  })
})
