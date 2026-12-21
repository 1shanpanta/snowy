import { useState } from 'react'
import { Bot, Check, Copy, Terminal } from 'lucide-react'
import { AGENT_KINDS, agentCommand, type AgentStep } from '../shared/agents'
import './add-agent.css'

/** The two commands that connect an agent. It is always on Home, so the way in is never hidden. */
export default function AddAgent({ hasAgents }: { hasAgents: boolean }) {
  const [kind, setKind] = useState(AGENT_KINDS[0]?.id ?? '')
  return (
    <section className={`add-agent${hasAgents ? '' : ' first'}`}>
      <h2>
        <Bot size={15} />
        {hasAgents ? 'Add another AI agent' : 'Add an AI agent'}
      </h2>
      <div className="kinds" role="tablist">
        {AGENT_KINDS.map((k) => (
          <button key={k.id} role="tab" aria-selected={k.id === kind} className={k.id === kind ? 'on' : ''} onClick={() => setKind(k.id)}>
            {k.label}
          </button>
        ))}
      </div>
      <div className="step">
        <span className="n">1</span>
        <div className="body">
          <div className="dim">Put the snowy command in your terminal. Do this once.</div>
          <button className="install" onClick={() => window.snowy.installCommand()}>
            <Terminal size={14} />
            Install the snowy command
          </button>
        </div>
      </div>
      <Step n={2} step="connect" kind={kind} text="Run this in a terminal. A box appears here. Press Allow." />
      <Step n={3} step="mcp" kind={kind} text="Then run this, so the agent can use the tools." />
    </section>
  )
}

function Step({ n, step, kind, text }: { n: number; step: AgentStep; kind: string; text: string }) {
  const [copied, setCopied] = useState(false)
  const command = agentCommand(kind, step) ?? ''
  const copy = async () => {
    if (!(await window.snowy.copyAgentCommand(kind, step))) return
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className="step">
      <span className="n">{n}</span>
      <div className="body">
        <div className="dim">{text}</div>
        <div className="command">
          <code>{command}</code>
          <button className="icon" aria-label={`Copy command ${n}`} onClick={copy}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        </div>
      </div>
    </div>
  )
}
