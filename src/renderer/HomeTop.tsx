import { useEffect, useState, type FormEvent } from 'react'
import { Search } from 'lucide-react'
import { googleSearch } from '../shared/url'
import { composing } from './ime'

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
export default function HomeTop({ profileId, groupId }: { profileId: string; groupId: string }) {
  const [text, setText] = useState('')
  const open = (input: string) => window.snowy.open(input, profileId, groupId, false)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (text.trim()) open(text)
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
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // The same as in the toolbar: Shift+Enter searches Google.
            if (e.key !== 'Enter' || !e.shiftKey || composing(e) || !text.trim()) return
            e.preventDefault()
            open(googleSearch(text))
          }}
        />
      </form>
    </>
  )
}
