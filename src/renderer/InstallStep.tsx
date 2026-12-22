import { useEffect, useState } from 'react'
import { Check, Terminal } from 'lucide-react'
import type { CommandState } from '../shared/types'
import CommandLine from './CommandLine'

/** Step 1: puts the snowy command in the terminal, and shows the result in place. */
export default function InstallStep() {
  // null until main answers, so the button never flashes for a user who has the command.
  const [command, setCommand] = useState<CommandState | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    void window.snowy.commandState().then((now) => live && setCommand((shown) => shown ?? now))
    return () => {
      live = false
    }
  }, [])
  const install = async () => {
    setBusy(true)
    setCommand(await window.snowy.installCommand())
    setBusy(false)
  }
  const ready = command?.kind === 'ready'
  return (
    <div className="step">
      <span className={`n${ready ? ' done' : ''}`}>{ready ? <Check size={14} aria-label="Done" /> : 1}</span>
      <div className="body" role="status">
        {command === null && <div className="dim">Looking for the snowy command.</div>}
        {ready && <div className="dim">The snowy command is in your terminal. Go to step 2.</div>}
        {command?.kind === 'missing' && <div className="dim">Put the snowy command in your terminal. Do this once.</div>}
        {command?.kind === 'failed' && <div className="problem">Could not install the snowy command. {command.message}</div>}
        {command?.kind === 'path' && (
          <>
            <div className="dim">Almost done. Run this, open a new terminal, then press Check again.</div>
            <CommandLine text={command.line} label="Copy command 1" copy={() => window.snowy.copyPathCommand()} />
          </>
        )}
        {command && !ready && (
          <button className="install" disabled={busy} onClick={install}>
            <Terminal size={14} />
            {busy ? 'Checking' : command.kind === 'path' ? 'Check again' : 'Install the snowy command'}
          </button>
        )}
      </div>
    </div>
  )
}
