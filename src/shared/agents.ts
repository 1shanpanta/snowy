/** The coding agents the Add an AI agent card explains. `id` is the client name that `snowy connect` and `snowy mcp` take. */
export type AgentKind = { id: string; label: string; mcp: string }

export const AGENT_KINDS: AgentKind[] = [
  { id: 'claude-code', label: 'Claude Code', mcp: 'claude mcp add snowy -- snowy mcp --client claude-code' },
  { id: 'codex', label: 'Codex', mcp: 'codex mcp add snowy -- snowy mcp --client codex' },
  { id: 'gemini-cli', label: 'Gemini CLI', mcp: 'gemini mcp add -s user snowy snowy mcp --client gemini-cli' },
  { id: 'opencode', label: 'opencode', mcp: 'opencode mcp add snowy --global -- snowy mcp --client opencode' }
]

/** Step 1 asks the user for access. Step 2 tells the agent where the tools are. */
export type AgentStep = 'connect' | 'mcp'

export function agentCommand(kindId: string, step: AgentStep): string | null {
  const kind = AGENT_KINDS.find((k) => k.id === kindId)
  if (!kind) return null
  return step === 'connect' ? `snowy connect ${kind.id}` : kind.mcp
}
