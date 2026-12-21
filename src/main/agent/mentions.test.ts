import { describe, expect, it } from 'vitest'
import { MentionBoard, prepareMention, type MentionDraft } from './mentions'

const granted = new Set(['work', 'personal'])
const base = { kind: 'pr' as const, label: 'Fix login', url: 'https://github.com/a/b/pull/1' }

describe('prepareMention', () => {
  it('uses the first granted space when none is given', () => {
    expect(prepareMention(base, granted)).toMatchObject({ ok: true, draft: { profile: 'work' } })
  })

  it('refuses a space outside the grant', () => {
    expect(prepareMention({ ...base, profile: 'bank' }, granted)).toMatchObject({ ok: false })
    expect(prepareMention({ ...base, profile: 'personal' }, granted)).toMatchObject({ ok: true })
  })

  it('refuses a url that is not http or https, in the item and in its links', () => {
    expect(prepareMention({ ...base, url: 'javascript:alert(1)' }, granted)).toMatchObject({ ok: false })
    expect(prepareMention({ ...base, url: 'file:///etc/passwd' }, granted)).toMatchObject({ ok: false })
    const links = [{ label: 'x', url: 'data:text/html,x' }]
    expect(prepareMention({ ...base, links }, granted)).toMatchObject({ ok: false })
  })

  it('drops a link that repeats the main url or an earlier link', () => {
    const links = [
      { label: 'Same', url: base.url },
      { label: 'Task', url: 'https://tasks.test/1' },
      { label: 'Task again', url: 'https://tasks.test/1' }
    ]
    const result = prepareMention({ ...base, links }, granted)
    expect(result.ok && result.draft.links).toEqual([{ label: 'Task', url: 'https://tasks.test/1' }])
  })

  it('turns control characters in a label into one clean line, and refuses an empty one', () => {
    const result = prepareMention({ ...base, label: '  a\n\tb\u0007  c ' }, granted)
    expect(result).toMatchObject({ ok: true, draft: { label: 'a b c' } })
    expect(prepareMention({ ...base, label: ' \n ' }, granted)).toMatchObject({ ok: false })
  })

  it('cuts a label at 120 characters and normalizes urls', () => {
    const result = prepareMention({ ...base, label: 'x'.repeat(300), url: 'https://example.com' }, granted)
    expect(result).toMatchObject({ ok: true, draft: { url: 'https://example.com/' } })
    expect(result.ok && result.draft.label).toHaveLength(120)
  })
})

const draft = (label: string): MentionDraft => ({ kind: 'task', label, url: 'https://t.test/', profile: 'work', links: [] })

describe('MentionBoard', () => {
  it('lists newest first, even when two arrive in the same millisecond', () => {
    const board = new MentionBoard(() => undefined, 50, () => 1000)
    board.add('a', draft('one'))
    board.add('b', draft('two'))
    board.add('a', draft('three'))
    expect(board.list().map((m) => m.label)).toEqual(['three', 'two', 'one'])
  })

  it('keeps the newest N of each client and leaves other clients alone', () => {
    const board = new MentionBoard(() => undefined, 3)
    board.add('b', draft('b1'))
    for (let n = 1; n <= 5; n++) board.add('a', draft(`a${n}`))
    expect(board.list().map((m) => m.label)).toEqual(['a5', 'a4', 'a3', 'b1'])
  })

  it('stamps the client and a unique id, and signals a change', () => {
    let changes = 0
    const board = new MentionBoard(() => changes++)
    const first = board.add('a', draft('one'))
    const second = board.add('a', draft('two'))
    expect(first).toMatchObject({ client: 'a', label: 'one' })
    expect(first.id).not.toBe(second.id)
    expect(changes).toBe(2)
  })

  it('forgets one client only', () => {
    const board = new MentionBoard(() => undefined)
    board.add('a', draft('one'))
    board.add('b', draft('two'))
    board.drop('a')
    expect(board.list().map((m) => m.client)).toEqual(['b'])
  })
})
