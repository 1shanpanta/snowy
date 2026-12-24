import { describe, expect, it, vi } from 'vitest'
import { event, findAll, mount, propsOf } from './test-dom'
import SuggestionList from './SuggestionList'

const rows = ['typed', 'one', 'two'].map((id) => ({ id, label: id, hint: '', icon: 'search' as const }))

describe('SuggestionList', () => {
  it('takes no mark from a pointer that lies still where the list opens', async () => {
    const onHover = vi.fn()
    const page = await mount(<SuggestionList rows={rows} selected={0} onHover={onHover} onPick={() => undefined} />)
    const move = (row: number, screenX: number, screenY: number) =>
      page.act(() => propsOf(findAll(page.container, (n) => n.nodeName === 'LI')[row]!).onMouseMove(event({ screenX, screenY })))
    // Chromium sends a move when content appears under the pointer, and again when the lines change.
    await move(1, 400, 90)
    await move(2, 400, 90)
    expect(onHover).not.toHaveBeenCalled()
    await move(2, 401, 90)
    expect(onHover).toHaveBeenCalledWith('two')
  })
})
