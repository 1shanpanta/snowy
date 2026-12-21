import { useRef, type KeyboardEvent } from 'react'
import { MousePointerClick } from 'lucide-react'
import type { PromptData } from '../shared/types'

type Write = Extract<PromptData, { kind: 'write' }>

const HOLD_MS = 600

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
  return (
    <main className="card" onKeyDown={onKeyDown}>
      <header>
        <MousePointerClick size={20} />
        <h1>{data.client} wants to act</h1>
      </header>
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
        <dd>{data.device ?? (data.sites.length ? data.sites.join(', ') : 'its tabs')}</dd>
      </dl>
      <footer>
        <button autoFocus onClick={() => window.snowyPrompt.answer(false)}>
          Deny
        </button>
        <HoldButton onDone={() => window.snowyPrompt.answer(true)} />
      </footer>
      <p className="note">
        {data.device
          ? `It can use every app on this device inside that time. Run snowy revoke ${data.client} to stop it.`
          : data.guard
            ? `${data.guard} can ban an account for automated actions. Reading needs no approval. Allow only what you need.`
            : `It can open other sites inside that time. Run snowy revoke ${data.client} to stop it.`}
      </p>
    </main>
  )
}
