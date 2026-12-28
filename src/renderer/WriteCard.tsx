import { useRef, useState, type KeyboardEvent } from 'react'
import { MousePointerClick } from 'lucide-react'
import { clip } from '../shared/clip'
import type { PromptData } from '../shared/types'

type Write = Extract<PromptData, { kind: 'write' }>

const HOLD_MS = 600
const SHOWN_SITES = 3
const SHOWN_LINK = 500

const siteList = (sites: string[]) =>
  sites.length > SHOWN_SITES ? `${sites.slice(0, SHOWN_SITES).join(', ')} and ${sites.length - SHOWN_SITES} more` : sites.join(', ')

/** Press and hold, so a stray click cannot approve. Letting go early cancels. */
function HoldButton({ onDone }: { onDone: () => void }) {
  const timer = useRef<number | undefined>(undefined)
  const [held, setHeld] = useState(false)
  const start = () => {
    clearTimeout(timer.current)
    timer.current = window.setTimeout(onDone, HOLD_MS)
    setHeld(true)
  }
  const stop = () => {
    clearTimeout(timer.current)
    setHeld(false)
  }
  return (
    <button
      className={`primary hold${held ? ' held' : ''}`}
      style={{ '--hold': `${HOLD_MS}ms` } as React.CSSProperties}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      // A key that was down before the button got the keyboard only repeats, so it approves nothing.
      onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && !e.repeat && start()}
      onKeyUp={stop}
      onBlur={stop}
    >
      <span>Hold to allow</span>
    </button>
  )
}

export default function WriteCard({ data }: { data: Write }) {
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') window.snowyPrompt.answer(false)
  }
  const host = data.sites[0]
  const linkWarning = `This link can send what it read to ${host}. Deny it if you did not ask for this.`
  return (
    <main className="card" onKeyDown={onKeyDown}>
      <header>
        <MousePointerClick size={20} />
        <h1>
          {data.client} wants to {data.sensitive ? `open a ${data.sensitive} site` : data.from ? 'open a link' : 'act'}
        </h1>
      </header>
      {data.from ? (
        // The link goes last, so a long one cannot push the other rows out of the card.
        <dl>
          <dt>To</dt>
          <dd>{host}</dd>
          {data.from.length > 0 && (
            <>
              <dt>Read</dt>
              <dd>{siteList(data.from)}</dd>
            </>
          )}
          <dt>Then</dt>
          <dd>
            {data.sensitive ? 'Open and read it' : `Open any link on ${host}`} for {data.minutes} minutes
          </dd>
          <dt>Link</dt>
          <dd>{clip(data.what, SHOWN_LINK, '...')}</dd>
        </dl>
      ) : (
        <dl>
          <dt>Now</dt>
          <dd>{data.what}</dd>
          <dt>Then</dt>
          <dd>
            {data.device
              ? `See and control the screen for ${data.minutes} minutes`
              : `Click, type and upload in its own tabs for ${data.minutes} minutes, on ${data.guard ?? host ?? 'this page'} only`}
          </dd>
          <dt>On</dt>
          <dd>{data.device ?? host ?? 'this page'}</dd>
        </dl>
      )}
      <footer>
        <button autoFocus onClick={() => window.snowyPrompt.answer(false)}>
          Deny
        </button>
        <HoldButton onDone={() => window.snowyPrompt.answer(true)} />
      </footer>
      <p className="note">
        {data.sensitive
          ? `The agent can see what you see there.${data.from?.length ? ` ${linkWarning}` : ''}`
          : data.from
            ? linkWarning
            : data.device
              ? `It can use every app on this device inside that time. Run snowy revoke ${data.client} to stop it.`
              : data.guard
                ? `${data.guard} can ban an account for automated actions. Reading needs no approval. Allow only what you need.`
                : `Other sites need their own approval. Run snowy revoke ${data.client} to stop it.`}
      </p>
    </main>
  )
}
