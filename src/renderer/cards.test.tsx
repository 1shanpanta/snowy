import { describe, expect, it } from 'vitest'
import { findAll, mount } from './test-dom'
import SecretCard from './SecretCard'
import WriteCard from './WriteCard'

const rows = async (card: React.ReactNode) => findAll((await mount(card)).container, (n) => n.nodeName === 'DD').map((n) => n.textContent)

describe('approval cards', () => {
  const write = { kind: 'write', client: 'codex', what: 'Click "Send"', minutes: 10, guard: null, device: null } as const

  it('names the first sites and counts the others', async () => {
    const sites = ['a.example', 'b.example', 'c.example', 'd.example', 'e.example']
    expect((await rows(<WriteCard data={{ ...write, sites }} />))[2]).toBe('a.example, b.example, c.example and 2 more')
    expect((await rows(<WriteCard data={{ ...write, sites: sites.slice(0, 3) }} />))[2]).toBe('a.example, b.example, c.example')
  })

  it('clips a long field name and keeps the whole site', async () => {
    const data = { kind: 'secret', client: 'codex', site: 'login.example.com', field: `${'a'.repeat(59)}😀${'b'.repeat(300)}`, label: 'Token' } as const
    expect((await rows(<SecretCard data={data} />))[0]).toBe(`${'a'.repeat(59)}😀... on login.example.com`)
  })
})
