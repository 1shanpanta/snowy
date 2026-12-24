import { useEffect, useState, type KeyboardEvent } from 'react'
import { Command, Globe, History, Search } from 'lucide-react'
import { buildResults, type PaletteData, type PaletteMatches } from '../shared/palette'
import { googleSearch } from '../shared/url'
import { colorVars } from './colors'
import { composing } from './ime'

/** A stable ref callback, so it runs only when another row becomes the selected one. */
const keepInView = (row: HTMLLIElement | null) => {
  row?.scrollIntoView({ block: 'nearest' })
}

export default function Palette({ data }: { data: PaletteData }) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const [found, setFound] = useState<PaletteMatches>({ bookmarks: [], history: [] })
  const { bookmarks, history } = query.trim() ? found : { bookmarks: [], history: [] }
  const items = buildResults(query, data.tabs, data.available, bookmarks, history)

  // A late answer for an older query is dropped.
  useEffect(() => {
    let current = true
    void window.snowyPalette.search(query).then((matches) => current && setFound(matches))
    return () => {
      current = false
    }
  }, [query])
  const pick = Math.min(selected, Math.max(items.length - 1, 0))

  const onKeyDown = (e: KeyboardEvent) => {
    const item = items[pick]
    if (composing(e)) return
    if (e.key === 'Escape') window.snowyPalette.close()
    // Shift+Enter searches Google, the same as in the address bar.
    else if (e.key === 'Enter' && e.shiftKey && item?.id === 'typed' && item.action.type === 'open')
      window.snowyPalette.run({ type: 'open', input: googleSearch(item.action.input) })
    else if (e.key === 'ArrowDown') setSelected((pick + 1) % Math.max(items.length, 1))
    else if (e.key === 'ArrowUp') setSelected((pick - 1 + items.length) % Math.max(items.length, 1))
    else if (e.key === 'Enter' && item) window.snowyPalette.run(item.action)
    else return
    e.preventDefault()
  }

  return (
    <main className="palette" style={colorVars(data.colors)} onKeyDown={onKeyDown}>
      <div className="entry">
        <Search size={16} />
        <input
          autoFocus
          value={query}
          spellCheck={false}
          placeholder="Search, open a site, switch tab, or type ! for a shortcut"
          onChange={(e) => {
            setQuery(e.target.value)
            setSelected(0)
          }}
        />
      </div>
      <ul>
        {items.map((item, index) => {
          const Icon = item.id.startsWith('history:')
            ? History
            : item.action.type === 'command' ? Command : item.action.type === 'open' ? Search : Globe
          return (
            <li
              key={item.id}
              ref={index === pick ? keepInView : undefined}
              className={index === pick ? 'on' : ''}
              onMouseMove={() => setSelected(index)}
              onClick={() => window.snowyPalette.run(item.action)}
            >
              <Icon size={15} />
              <span className="label">{item.label}</span>
              <span className="hint">{item.hint}</span>
            </li>
          )
        })}
        {items.length === 0 && <li className="none">Nothing matches</li>}
      </ul>
    </main>
  )
}
