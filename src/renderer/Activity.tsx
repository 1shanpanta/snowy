import { useEffect, useState } from 'react'
import type { ActivityEntry } from '../shared/activity'
import { formatBytes } from '../shared/size'

// The day too, because snowy can stay open for days.
const TIME = { weekday: 'short', hour: 'numeric', minute: '2-digit', second: '2-digit' } as const
const NOTES = { card: 'You allowed it', window: 'You allowed it earlier' }

function line({ at, client, tool, target, args, url, bytes }: ActivityEntry): string {
  const site = url && URL.canParse(url) ? new URL(url).host : ''
  return [
    new Date(at).toLocaleString([], TIME),
    client,
    tool.replaceAll('_', ' ') + (target ? ` "${target}"` : ''),
    typeof args['text'] === 'string' ? args['text'] : '',
    site,
    bytes === undefined ? '' : formatBytes(bytes)
  ]
    .filter(Boolean)
    .join(' · ')
}

/** What the agents did. The list is asked for only while it is open. */
export default function Activity({ total }: { total: number }) {
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<ActivityEntry[]>([])
  useEffect(() => {
    if (open) void window.snowy.activity().then(setEntries)
  }, [open, total])
  if (!total) return null
  return (
    <section className="activity">
      <h2>
        Activity <span className="dim">{total}</span>
      </h2>
      <div className="bar">
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide' : 'Show'}
        </button>
        <button onClick={() => window.snowy.saveActivity()}>Save as JSON</button>
      </div>
      {open && entries.length > 0 && (
        <ul>
          {entries.map((entry, index) => {
            const note = [entry.approval && NOTES[entry.approval], entry.error].filter(Boolean).join(' · ')
            return (
              // Counted from the oldest, so a new entry on top does not rename the rows under it.
              <li key={total - index}>
                <div>{line(entry)}</div>
                {note && <div className="dim">{note}</div>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
