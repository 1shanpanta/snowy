import { describe, expect, it } from 'vitest'
import { DEFAULT_LOOK, paletteOf } from '../shared/look'
import { byClass, event, mount, propsOf } from './test-dom'
import Palette from './Palette'

describe('Palette', () => {
  it('keeps the selected row in view', async () => {
    Object.assign(window, { snowyPalette: { run() {}, close() {}, search: async () => ({ bookmarks: [], history: [] }) } })
    const tabs = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, title: `Tab ${i}`, url: 'https://example.com/', profile: 'Personal' }))
    const page = await mount(<Palette data={{ tabs, available: ['new-tab', 'reopen-tab', 'open-last', 'home', 'stop-agents'], colors: paletteOf(DEFAULT_LOOK) }} />)
    // 13 rows of 36 px in a 420 px window. Arrow up from the first row selects the last one.
    await page.act(() => propsOf(byClass(page.container, 'palette')[0]!).onKeyDown(event({ key: 'ArrowUp' })))
    const row = byClass(page.container, 'on')[0]!
    expect(row.textContent).toContain('Stop all agents')
    expect(row.scrolledIntoView).toBeGreaterThan(0)
  })
})
