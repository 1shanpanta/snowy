import { useState, type FormEvent, type KeyboardEvent } from 'react'
import { KeyRound } from 'lucide-react'
import { MAX_SECRET_LENGTH } from '../shared/secret'
import type { PromptData } from '../shared/types'

type Secret = Extract<PromptData, { kind: 'secret' }>

export default function SecretCard({ data }: { data: Secret }) {
  const [value, setValue] = useState('')
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') window.snowyPrompt.answer(false)
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (value) window.snowyPrompt.submitSecret(value)
  }
  return (
    <main className="card" onKeyDown={onKeyDown}>
      <header>
        <KeyRound size={20} />
        <h1>{data.client} needs a secret</h1>
      </header>
      <dl>
        <dt>For</dt>
        <dd>
          {data.field} on {data.site}
        </dd>
        <dt>Called</dt>
        <dd>{data.label}</dd>
      </dl>
      <form onSubmit={submit}>
        <input
          type="password"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          maxLength={MAX_SECRET_LENGTH}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label={`Secret for ${data.label}`}
        />
        <footer>
          <button type="button" onClick={() => window.snowyPrompt.answer(false)}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!value}>
            Fill
          </button>
        </footer>
      </form>
      <p className="note">snowy types it into the page. {data.client} never sees it. Cancel if the site is not the one you expect.</p>
    </main>
  )
}
