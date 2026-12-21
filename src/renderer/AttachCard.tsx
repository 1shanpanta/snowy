import type { KeyboardEvent } from 'react'
import { Paperclip } from 'lucide-react'
import { formatBytes } from '../shared/size'
import type { PromptData } from '../shared/types'

type Attach = Extract<PromptData, { kind: 'attach' }>

export default function AttachCard({ data }: { data: Attach }) {
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') window.snowyPrompt.answer(false)
  }
  return (
    <main className="card" onKeyDown={onKeyDown}>
      <header>
        <Paperclip size={20} />
        <h1>Give {data.client} this file?</h1>
      </header>
      <dl>
        <dt>File</dt>
        <dd>{data.name}</dd>
        <dt>Size</dt>
        <dd>{formatBytes(data.size)}</dd>
        <dt>Then</dt>
        <dd>{data.client} can read this file and upload it to a page. It cannot see other files.</dd>
      </dl>
      <footer>
        <button autoFocus onClick={() => window.snowyPrompt.answer(false)}>
          Deny
        </button>
        <button className="primary" onClick={() => window.snowyPrompt.answer(true)}>
          Allow
        </button>
      </footer>
      <p className="note">The file stays attached until you revoke or stop {data.client}.</p>
    </main>
  )
}
