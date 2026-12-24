import { useRef, type MouseEvent } from 'react'
import { AppWindow, Bookmark, Globe, History, Search } from 'lucide-react'
import type { SuggestionRow } from '../shared/suggestions'
import './suggestions.css'

const ICONS = { search: Search, go: Globe, tab: AppWindow, bookmark: Bookmark, history: History }

/** A stable ref callback, so it runs only when another row becomes the selected one. */
const keepInView = (row: HTMLLIElement | null) => {
  row?.scrollIntoView({ block: 'nearest' })
}

type Props = {
  rows: SuggestionRow[]
  selected: number
  onHover(id: string): void
  onPick(id: string, newTab: boolean): void
}

/** The lines under an address field. */
export default function SuggestionList({ rows, selected, onHover, onPick }: Props) {
  // Where the pointer was first seen. A list that opens under a still pointer gets a move from there,
  // and that move must not take the mark from the typed text.
  const rest = useRef<{ x: number; y: number } | null>(null)
  const moved = ({ screenX: x, screenY: y }: MouseEvent) => {
    rest.current ??= { x, y }
    return x !== rest.current.x || y !== rest.current.y
  }
  return (
    // A press must not take the keyboard from the field, which would close the list before the click.
    <ul className="suggestion-list" role="listbox" onMouseDown={(e) => e.preventDefault()}>
      {rows.map((row, index) => {
        const Icon = ICONS[row.icon]
        return (
          <li
            key={row.id}
            role="option"
            aria-selected={index === selected}
            className={index === selected ? 'on' : ''}
            ref={index === selected ? keepInView : undefined}
            onMouseMove={(e) => moved(e) && index !== selected && onHover(row.id)}
            onClick={(e) => onPick(row.id, e.metaKey)}
          >
            <Icon size={15} />
            <span className="label">{row.label}</span>
            <span className="hint">{row.hint}</span>
          </li>
        )
      })}
    </ul>
  )
}
