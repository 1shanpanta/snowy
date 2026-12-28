import { useEffect, useRef } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import type { FindState } from '../shared/types'
import { composing } from './ime'

/** Replaces the address field while the user searches the page. */
export default function FindBar({ find }: { find: FindState }) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [find.opened])
  return (
    // Here and not on the field, so Escape also works after a click on an arrow.
    <div className="address find" onKeyDown={(e) => !composing(e) && e.key === 'Escape' && window.snowy.closeFind()}>
      <input
        ref={input}
        aria-label="Find in page"
        placeholder="Find in page"
        spellCheck={false}
        onChange={(e) => window.snowy.find(e.target.value)}
        onKeyDown={(e) => !composing(e) && e.key === 'Enter' && window.snowy.findStep(!e.shiftKey)}
      />
      <span className="find-count" role="status">
        {find.of === null ? '' : find.of === 0 ? 'No matches' : `${find.at} of ${find.of}`}
      </span>
      <button className="icon" aria-label="Previous match" title="Previous match (Cmd+Shift+G)" disabled={!find.of} onClick={() => window.snowy.findStep(false)}>
        <ChevronUp size={14} />
      </button>
      <button className="icon" aria-label="Next match" title="Next match (Cmd+G)" disabled={!find.of} onClick={() => window.snowy.findStep(true)}>
        <ChevronDown size={14} />
      </button>
      <button className="icon" aria-label="Close find" title="Close (Esc)" onClick={() => window.snowy.closeFind()}>
        <X size={14} />
      </button>
    </div>
  )
}
