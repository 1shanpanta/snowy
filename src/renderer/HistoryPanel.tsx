import { memo, useEffect, useRef, useState, type MouseEvent, type RefObject, type UIEvent } from 'react'
import { Globe, Search, Trash2, X } from 'lucide-react'
import type { HistoryPage, Visit } from '../shared/history'
import { behindClicks } from './behind'
import './history.css'

/** How many rows one scroll to the end adds. */
const PAGE = 100

type Where = { profileId: string; groupId: string }

// Made once: a formatter for each of thousands of rows is slow.
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
const pastYearFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

/** The name of the day of a visit, as it reads at `now`. */
export function dayLabel(at: number | undefined, now: number): string {
  if (at === undefined) return 'Earlier'
  const day = new Date(at)
  const today = new Date(now)
  if (day.toDateString() === today.toDateString()) return 'Today'
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (day.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return (day.getFullYear() === today.getFullYear() ? dayFormat : pastYearFormat).format(day)
}

const siteOf = (url: string): string => new URL(url).host.replace(/^www\./, '')

/** The visited pages of one space, newest first. Give it the space as its key, so no search carries over. */
export default function HistoryPanel({ where, asked }: { where: Where; asked: number }) {
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [page, setPage] = useState<HistoryPage | null>(null)
  const [today, setToday] = useState(() => new Date().toDateString())
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const { profileId, groupId } = where

  // Changes can come faster than answers, so they wait for the read that runs and then make one more.
  useEffect(() => {
    let stale = false
    let reading = false
    let again = false
    const read = () => {
      if (reading) {
        again = true
        return
      }
      reading = true
      again = false
      void window.snowy.historyList(profileId, query, limit).then((found) => {
        reading = false
        if (stale) return
        setPage(found)
        if (again) read()
      })
    }
    read()
    const stop = window.snowy.onHistory(read)
    return () => {
      stale = true
      stop()
    }
  }, [profileId, query, limit])

  // A timer set for midnight comes late when the Mac slept, so it looks twice a minute.
  useEffect(() => {
    const timer = setInterval(() => setToday(new Date().toDateString()), 30_000)
    return () => clearInterval(timer)
  }, [])

  // Also on a second Cmd+Y with the view open.
  useEffect(() => {
    search.current?.focus()
    search.current?.select()
  }, [asked])

  const more = (e: UIEvent<HTMLDivElement>) => {
    const { scrollTop, clientHeight, scrollHeight } = e.currentTarget
    // Fewer rows than asked for means the next page is on its way.
    if (page?.more && page.visits.length >= limit && scrollHeight - scrollTop - clientHeight < 200) setLimit(limit + PAGE)
  }

  const now = Date.parse(today)
  let last = ''

  return (
    <div className="panel">
      <div className="panel-bar">
        <label className="panel-search">
          <Search size={14} />
          <input
            ref={search}
            value={query}
            spellCheck={false}
            placeholder="Search history"
            onChange={(e) => {
              setQuery(e.target.value)
              setLimit(PAGE)
              if (list.current) list.current.scrollTop = 0
            }}
          />
        </label>
        <button className="icon" aria-label="Clear history of this space" title="Clear history of this space" onClick={() => window.snowy.historyClearMenu(profileId)}>
          <Trash2 size={14} />
        </button>
      </div>
      <div className="panel-list" ref={list} onScroll={more}>
        {page?.visits.length === 0 && <p className="panel-empty">{query.trim() ? 'No page matches.' : 'No history in this space.'}</p>}
        {page?.visits.flatMap((visit) => {
          const day = dayLabel(visit.at, now)
          const row = <Row key={visit.url} visit={visit} groupId={groupId} search={search} />
          if (day === last) return [row]
          last = day
          return [
            <h3 className="history-day" key={`day ${day} ${visit.url}`}>
              {day}
            </h3>,
            row
          ]
        })}
      </div>
    </div>
  )
}

// Each read gives new objects, so rows compare what they show. A long list then draws only what changed.
const Row = memo(HistoryRow, (a, b) => a.groupId === b.groupId && a.visit.url === b.visit.url && a.visit.title === b.visit.title && a.visit.at === b.visit.at)

function HistoryRow({ visit, groupId, search }: { visit: Visit; groupId: string; search: RefObject<HTMLInputElement | null> }) {
  const name = visit.title || visit.url
  const remove = (e: MouseEvent<HTMLButtonElement>) => {
    // A click from the keyboard counts no press. Its button goes with the row, so the focus moves on first.
    if (e.detail === 0) {
      let next = e.currentTarget.parentNode!.nextSibling
      // A day heading can stand between two rows.
      while (next && next.nodeName !== 'DIV') next = next.nextSibling
      const target = (next?.firstChild as HTMLElement | undefined) ?? search.current
      target?.focus()
    }
    window.snowy.historyRemove(visit.profileId, visit.url)
  }
  return (
    <div className="history-row">
      <button
        className="history-page"
        title={`${name}\n${visit.url}`}
        {...behindClicks((behind) => window.snowy.open(visit.url, visit.profileId, groupId, false, behind))}
      >
        <Globe size={14} />
        <span className="title">{name}</span>
        <span className="site">{siteOf(visit.url)}</span>
        {visit.at !== undefined && <time dateTime={new Date(visit.at).toISOString()}>{timeFormat.format(visit.at)}</time>}
      </button>
      <button className="icon delete" aria-label={`Remove ${name} from history`} title="Remove from history" onClick={remove}>
        <X size={13} />
      </button>
    </div>
  )
}
