import type { KeyboardEvent } from 'react'
import { Snowflake } from 'lucide-react'
import type { PromptData } from '../shared/types'

type Connect = Extract<PromptData, { kind: 'connect' }>

const list = (items: string[]) => items.join(', ')

export default function ConnectCard({ data }: { data: Connect }) {
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') window.snowyPrompt.answer(false)
  }
  return (
    <main className="card" onKeyDown={onKeyDown}>
      <header>
        <Snowflake size={20} />
        <h1>Allow {data.client}?</h1>
      </header>
      <dl>
        <dt>Can</dt>
        <dd>Read pages in {list(data.profiles)}. To click or type, it must ask you first.</dd>
        <dt>From</dt>
        <dd>
          {data.from}, in {data.folder}
        </dd>
        <dt>For</dt>
        <dd>{data.hours} hours</dd>
      </dl>
      <footer>
        <button autoFocus onClick={() => window.snowyPrompt.answer(false)}>
          Deny
        </button>
        <button className="primary" onClick={() => window.snowyPrompt.answer(true)}>
          Allow
        </button>
      </footer>
      <p className="note">The name and the source are the program's own words. snowy cannot check them.</p>
    </main>
  )
}
