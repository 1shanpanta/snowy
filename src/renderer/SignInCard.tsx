import { useState, type FormEvent, type KeyboardEvent } from 'react'
import { LockKeyhole } from 'lucide-react'
import { MAX_SECRET_LENGTH } from '../shared/secret'
import type { PromptData } from '../shared/types'
import { composing } from './ime'

type Data = Extract<PromptData, { kind: 'sign-in' }>

export default function SignInCard({ data }: { data: Data }) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const empty = !name && !password
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !composing(e)) window.snowyPrompt.answer(false)
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!empty) window.snowyPrompt.signIn(name, password)
  }
  const field = { autoComplete: 'off', spellCheck: false, maxLength: MAX_SECRET_LENGTH }
  return (
    <main className="card sign-in" onKeyDown={onKeyDown}>
      <header>
        <LockKeyhole size={20} />
        <h1>
          Sign in to {data.proxy ? 'the proxy ' : ''}
          {data.host}
        </h1>
      </header>
      {data.wrong && <p role="alert">Wrong name or password. Try again.</p>}
      {data.insecure && <p>This connection is not private. The password is sent without protection.</p>}
      <form onSubmit={submit}>
        <input {...field} autoFocus placeholder="Name" aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <input {...field} type="password" placeholder="Password" aria-label="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <footer>
          <button type="button" onClick={() => window.snowyPrompt.answer(false)}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={empty}>
            Sign In
          </button>
        </footer>
      </form>
    </main>
  )
}
