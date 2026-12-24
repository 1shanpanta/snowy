import { useEffect, useState } from 'react'
import { buildResults, type PaletteItem, type PaletteMatches } from '../shared/palette'
import type { SuggestionRow } from '../shared/suggestions'
import type { Tab } from '../shared/types'

const NONE: PaletteMatches = { bookmarks: [], history: [] }

const toRow = ({ id, label, hint, action }: PaletteItem): SuggestionRow => {
  if (action.type === 'activate') return { id, label, hint: 'Switch to tab', icon: 'tab' }
  const icon = id.startsWith('history:') ? 'history' : id.startsWith('bookmark:') ? 'bookmark' : hint === 'Go' ? 'go' : 'search'
  return { id, label, hint, icon }
}

/**
 * The lines under an address field, from the same matching as the command bar. The first line is what
 * Enter does for the text as it is. An empty `query` is a closed list.
 */
export function useSuggestions(query: string, tabs: Tab[]) {
  const [found, setFound] = useState(NONE)
  const [selected, setSelected] = useState(0)
  const open = query.trim() !== ''
  if (!open && found !== NONE) setFound(NONE)

  // A late answer for an older query is dropped.
  useEffect(() => {
    if (!query.trim()) return
    let current = true
    void window.snowy.suggest(query).then((matches) => current && setFound(matches))
    return () => {
      current = false
    }
  }, [query])

  const all = open
    ? buildResults(
        query,
        tabs.map(({ id, title, url }) => ({ id, title, url, profile: '' })),
        [],
        found.bookmarks,
        found.history,
        // Enter in an address field does not read bangs.
        false
      )
    : []
  // Without a line for the text itself, such as for a `javascript:` address, Enter would do another thing.
  const items = all[0]?.id === 'typed' ? all : []
  const pick = Math.min(selected, Math.max(items.length - 1, 0))
  return {
    items,
    rows: items.map(toRow),
    pick,
    select: setSelected,
    step: (by: 1 | -1) => setSelected((pick + by + items.length) % items.length)
  }
}
