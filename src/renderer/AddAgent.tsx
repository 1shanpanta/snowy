import { Bot } from 'lucide-react'
import { AGENT_KINDS, agentCommand, type AgentStep } from '../shared/agents'
import CommandLine from './CommandLine'
import InstallStep from './InstallStep'
import './add-agent.css'

/** The two commands that connect an agent. It is always on Home, so the way in is never hidden. */
export default function AddAgent({ hasAgents, kind, onKind }: { hasAgents: boolean; kind: string; onKind: (id: string) => void }) {
  return (
    <section className={`add-agent${hasAgents ? '' : ' first'}`}>
      <h2>
        <Bot size={15} />
        {hasAgents ? 'Add another AI agent' : 'Add an AI agent'}
      </h2>
      <div className="kinds" role="tablist">
        {AGENT_KINDS.map((k) => (
          <button key={k.id} role="tab" aria-selected={k.id === kind} className={k.id === kind ? 'on' : ''} onClick={() => onKind(k.id)}>
            {k.label}
          </button>
        ))}
      </div>
      <InstallStep />
      <Step n={2} step="connect" kind={kind} text="Run this in a terminal. A box appears here. Press Allow." />
      <Step n={3} step="mcp" kind={kind} text="Then run this, so the agent can use the tools." />
    </section>
  )
}

function Step({ n, step, kind, text }: { n: number; step: AgentStep; kind: string; text: string }) {
  return (
    <div className="step">
      <span className="n">{n}</span>
      <div className="body">
        <div className="dim">{text}</div>
        <CommandLine text={agentCommand(kind, step) ?? ''} label={`Copy command ${n}`} copy={() => window.snowy.copyAgentCommand(kind, step)} />
      </div>
    </div>
  )
}
