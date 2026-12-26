import { useEffect, useState, type FormEvent } from 'react'
import { Search } from 'lucide-react'
import type { Tab } from '../shared/types'
import { googleSearch } from '../shared/url'
import { composing } from './ime'
import SuggestionList from './SuggestionList'
import { useSuggestions } from './useSuggestions'

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const day = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' })

function Clock() {
  const [now, setNow] = useState(() => new Date())
  // One timer for each minute, set again from the real time, so it does not drift or wake the Mac each second.
  useEffect(() => {
    const timer = setTimeout(() => setNow(new Date()), 60_000 - (Date.now() % 60_000))
    return () => clearTimeout(timer)
  }, [now])
  return (
    <h1>
      <time dateTime={now.toISOString()}>{time.format(now)}</time>
      <span>{day.format(now)}</span>
    </h1>
  )
}

/** The clock, and a field that opens what the user types in a new tab of the current space. */
export default function HomeTop({ profileId, groupId, tabs }: { profileId: string; groupId: string; tabs: Tab[] }) {
  const [text, setText] = useState('')
  const [listed, setListed] = useState(false)
  const list = useSuggestions(listed ? text : '', tabs.filter((tab) => tab.profileId === profileId))
  const open = (input: string, behind = false) => window.snowy.open(input, profileId, groupId, false, behind)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (text.trim()) open(text)
  }
  /** A click with Cmd leaves the new tab behind Home. */
  const take = (id: string, behind = false) => {
    const action = list.items[list.indexOf(id)]?.action
    if (action?.type === 'activate') window.snowy.activate(action.tabId)
    else if (action?.type === 'open') open(action.input, behind)
  }
  return (
    <>
      <Clock />
      <form className="home-search" onSubmit={submit}>
        <Search size={18} />
        <input
          value={text}
          spellCheck={false}
          aria-label="Search or enter address"
          placeholder="Search or enter address"
          onChange={(e) => {
            setText(e.target.value)
            setListed(true)
            list.select(null)
          }}
          onBlur={() => setListed(false)}
          onKeyDown={(e) => {
            if (composing(e)) return
            const shown = list.items.length > 0
            // The same as in the toolbar: Shift+Enter searches Google.
            if (e.key === 'Enter' && e.shiftKey && text.trim()) open(googleSearch(text))
            else if (e.key === 'Enter' && list.pick > 0) take(list.items[list.pick]!.id)
            else if (shown && e.key === 'ArrowDown') list.step(1)
            else if (shown && e.key === 'ArrowUp') list.step(-1)
            else if (shown && e.key === 'Escape') setListed(false)
            else return
            e.preventDefault()
          }}
        />
        {list.rows.length > 0 && <SuggestionList rows={list.rows} selected={list.pick} onHover={list.select} onPick={take} />}
      </form>
    </>
  )
}
