import { useRef, type KeyboardEvent } from 'react'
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
  const start = () => {
    clearTimeout(timer.current)
    timer.current = window.setTimeout(onDone, HOLD_MS)
  }
  const stop = () => clearTimeout(timer.current)
  return (
    <button
      className="primary hold"
      style={{ '--hold': `${HOLD_MS}ms` } as React.CSSProperties}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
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
  return (
    <main className="card" onKeyDown={onKeyDown}>
      <header>
        <MousePointerClick size={20} />
        <h1>
          {data.client} wants to {data.from ? 'open a link' : 'act'}
        </h1>
      </header>
      {data.from ? (
        // The link goes last, so a long one cannot push the other rows out of the card.
        <dl>
          <dt>To</dt>
          <dd>{host}</dd>
          <dt>Read</dt>
          <dd>{siteList(data.from)}</dd>
          <dt>Then</dt>
          <dd>
            Open any link on {host} for {data.minutes} minutes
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
              : `Click, type and upload in its own tabs for ${data.minutes} minutes${data.guard ? `, on ${data.guard} only` : ''}`}
          </dd>
          <dt>On</dt>
          <dd>{data.device ?? (data.sites.length ? siteList(data.sites) : 'its tabs')}</dd>
        </dl>
      )}
      <footer>
        <button autoFocus onClick={() => window.snowyPrompt.answer(false)}>
          Deny
        </button>
        <HoldButton onDone={() => window.snowyPrompt.answer(true)} />
      </footer>
      <p className="note">
        {data.from
          ? `This link can send what it read to ${host}. Deny it if you did not ask for this.`
          : data.device
            ? `It can use every app on this device inside that time. Run snowy revoke ${data.client} to stop it.`
            : data.guard
              ? `${data.guard} can ban an account for automated actions. Reading needs no approval. Allow only what you need.`
              : `It can open other sites inside that time. Run snowy revoke ${data.client} to stop it.`}
      </p>
    </main>
  )
}
