import type { FormEvent } from 'react'
import { Crosshair } from 'lucide-react'
import type { InspectState } from '../shared/types'
import { composing } from './ime'

/** The toolbar switch for inspect mode. Cmd+Shift+I does the same. */
export function InspectButton({ inspect, disabled }: { inspect: InspectState; disabled: boolean }) {
  const on = inspect.phase !== 'off'
  return (
    <button
      className={`reopen${on ? ' on' : ''}`}
      aria-label="Point"
      title="Point at Element (Cmd+Shift+I)"
      aria-pressed={on}
      disabled={disabled && !on}
      onClick={() => window.snowy.toggleInspect()}
    >
      <Crosshair size={14} />
      <span className="label">Point</span>
    </button>
  )
}

/** Replaces the address field while inspect mode is on: a hint while picking, then the note field. */
export function InspectBar({ inspect }: { inspect: InspectState }) {
  if (inspect.phase === 'note') return <NoteForm target={inspect.target} />
  return <div className="address inspect-hint">Click an element on the page. Esc cancels.</div>
}

function NoteForm({ target }: { target: string }) {
  const send = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const note = new FormData(e.currentTarget).get('note')
    window.snowy.sendInspect(typeof note === 'string' ? note.trim() : '')
  }
  return (
    <form className="address inspect-note" onSubmit={send}>
      <span className="inspect-target" title={target}>
        {target}
      </span>
      <input
        name="note"
        autoFocus
        autoComplete="off"
        maxLength={500}
        placeholder="Add a note for the agent. Enter sends, Esc cancels."
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !composing(e)) window.snowy.toggleInspect()
        }}
      />
    </form>
  )
}
