import { useLayoutEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import type { SuggestionData } from '../shared/suggestions'
import './colors.css'
import { colorVars } from './colors'
import SuggestionList from './SuggestionList'
import './suggestions-window.css'

function Dropdown({ rows, selected, colors }: SuggestionData) {
  const box = useRef<HTMLElement>(null)
  // The full height of the list, also while the window is still smaller than the list.
  useLayoutEffect(() => {
    const list = box.current?.firstElementChild
    if (!box.current || !list) return
    window.snowySuggestions.drawn(box.current.offsetHeight + list.scrollHeight - list.clientHeight)
  })
  if (rows.length === 0) return null
  return (
    <main className="suggestions" style={colorVars(colors)} ref={box}>
      <SuggestionList rows={rows} selected={selected} onHover={window.snowySuggestions.hover} onPick={window.snowySuggestions.pick} />
    </main>
  )
}

const root = createRoot(document.getElementById('root')!)
// Listens before the page has loaded, so the first list from main is not lost.
window.snowySuggestions.onData((data) => root.render(<Dropdown {...data} />))
