import { describe, expect, it, vi } from 'vitest'
import { byText, event, mount, propsOf } from './test-dom'
import type { Mention } from '../shared/mentions'
import ReviewQueue from './ReviewQueue'

const pr = (id: string): Mention => ({
  id, client: 'claude-code', kind: 'pr', label: `PR ${id}`, url: `https://example.com/${id}`, profile: 'personal', links: [], at: 0
})

describe('ReviewQueue', () => {
  it('opens the pull request on screen when a newer one arrives', async () => {
    const openMention = vi.fn()
    Object.assign(window, { snowy: { openMention } })
    const page = await mount(<ReviewQueue mentions={[pr('A')]} names={{}} />)
    await page.render(<ReviewQueue mentions={[pr('B'), pr('A')]} names={{}} />)
    await page.act(() => propsOf(byText(page.container, 'button', 'Open')).onClick(event({ metaKey: false, shiftKey: false })))
    expect(openMention).toHaveBeenCalledWith('A', false)
  })

  it.each([
    ['Cmd+click', 'onClick', { metaKey: true }],
    ['a middle click', 'onAuxClick', { button: 1 }]
  ])('leaves its tabs behind on %s', async (_how, handler, init) => {
    const openMention = vi.fn()
    Object.assign(window, { snowy: { openMention } })
    const page = await mount(<ReviewQueue mentions={[pr('A')]} names={{}} />)
    await page.act(() => propsOf(byText(page.container, 'button', 'Open'))[handler](event(init)))
    expect(openMention.mock.calls).toEqual([['A', true]])
  })
})
