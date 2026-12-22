import { useState, type FormEvent } from 'react'
import { Check, Copy, Pause, Play, ShieldOff } from 'lucide-react'
import { AGENT_KINDS } from '../shared/agents'
import type { AgentInfo, AppState, Profile, Question } from '../shared/types'
import AddAgent from './AddAgent'
import './home.css'
import RecipeRuns from './RecipeRuns'
import ReviewQueue from './ReviewQueue'

export default function Home({ state }: { state: AppState }) {
  const names = Object.fromEntries(state.profiles.map((profile) => [profile.id, profile.name]))
  // Held here, because Add agent moves below the list when an agent connects and mounts again.
  const [kind, setKind] = useState(AGENT_KINDS[0]?.id ?? '')
  return (
    <main className="home">
      <h1>Home</h1>
      {state.questions.length > 0 && (
        <section>
          <h2>Needs you</h2>
          {state.questions.map((question) => (
            <QuestionCard key={question.id} question={question} />
          ))}
        </section>
      )}
      <ReviewQueue mentions={state.mentions} names={names} />
      <RecipeRuns runs={state.recipeRuns} />
      {state.agents.length === 0 && <AddAgent hasAgents={false} kind={kind} onKind={setKind} />}
      <section>
        <h2>Agents</h2>
        {state.agents.length === 0 ? (
          <p className="dim">No agent has access yet.</p>
        ) : (
          state.agents.map((agent) => (
            <AgentRow key={agent.client} agent={agent} names={names} spaces={state.profiles} />
          ))
        )}
      </section>
      {state.agents.length > 0 && <AddAgent hasAgents kind={kind} onKind={setKind} />}
    </main>
  )
}

function QuestionCard({ question }: { question: Question }) {
  const [text, setText] = useState('')
  const [copied, setCopied] = useState(false)
  const send = (e: FormEvent) => {
    e.preventDefault()
    if (text.trim()) window.snowy.answerQuestion(question.id, { kind: 'typed', text: text.trim() })
  }
  // Main copies the question's own text by id, so the answer the user is typing is never copied.
  const copy = async () => {
    if (!(await window.snowy.copyQuestion(question.id))) return
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className="question">
      <div className="who">
        {question.client} asks
        <button className="icon copy" aria-label="Copy question" onClick={copy}>
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>
      <p>{question.text}</p>
      {question.options.length > 0 && (
        <div className="options">
          {question.options.map((option) => (
            <button key={option} onClick={() => window.snowy.answerQuestion(question.id, { kind: 'choice', text: option })}>
              {option}
            </button>
          ))}
        </div>
      )}
      <form onSubmit={send}>
        <input value={text} placeholder="Or type an answer" onChange={(e) => setText(e.target.value)} />
        <button type="submit" disabled={!text.trim()}>
          Send
        </button>
      </form>
    </div>
  )
}

function AgentRow({ agent, names, spaces }: { agent: AgentInfo; names: Record<string, string>; spaces: Profile[] }) {
  const [confirming, setConfirming] = useState(false)
  const missing = spaces.filter((space) => !agent.profiles.includes(space.id))
  const status = agent.stopped ? 'Stopped' : (agent.step ?? (agent.connected ? 'Idle' : 'Not connected'))
  const tone = agent.stopped
    ? 'is-stopped'
    : agent.waiting
      ? 'is-waiting'
      : agent.step
        ? 'is-working'
        : agent.connected
          ? 'is-idle'
          : 'is-away'
  return (
    <div className={`agent ${tone}`}>
      <span className="dot" />
      <div className="info">
        <div className="name">{agent.client}</div>
        <div className="dim">
          {status} · {agent.profiles.map((id) => names[id] ?? id).join(', ')} · {agent.tabs} {agent.tabs === 1 ? 'tab' : 'tabs'}
          {agent.sessions > 1 && ` · ${agent.sessions} sessions`}
          {agent.inbox > 0 && ` · ${agent.inbox} unread`}
        </div>
      </div>
      {confirming ? (
        <>
          <span className="dim">Revoke {agent.client}?</span>
          <button className="stop" onClick={() => setConfirming(false)}>
            Cancel
          </button>
          <button className="stop danger" onClick={() => window.snowy.revokeAgent(agent.client)}>
            Revoke
          </button>
        </>
      ) : (
        <>
          {agent.waiting === 'signin' && (
            <button className="stop go" onClick={() => window.snowy.continueAgent(agent.client)}>
              Continue
            </button>
          )}
          {missing.length > 0 && (
            <select
              className="agent-space"
              value=""
              aria-label={`Add a space to ${agent.client}`}
              onChange={(e) => window.snowy.addAgentSpace(agent.client, e.target.value)}
            >
              <option value="" disabled>
                Add space
              </option>
              {missing.map((space) => (
                <option key={space.id} value={space.id}>
                  {space.name}
                </option>
              ))}
            </select>
          )}
          <button
            className="stop"
            onClick={() => window.snowy.stopAgent(agent.client, !agent.stopped)}
            aria-label={agent.stopped ? `Resume ${agent.client}` : `Stop ${agent.client}`}
          >
            {agent.stopped ? <Play size={13} /> : <Pause size={13} />}
            {agent.stopped ? 'Resume' : 'Stop'}
          </button>
          <button className="stop" onClick={() => setConfirming(true)} aria-label={`Revoke ${agent.client}`}>
            <ShieldOff size={13} />
            Revoke
          </button>
        </>
      )}
    </div>
  )
}
