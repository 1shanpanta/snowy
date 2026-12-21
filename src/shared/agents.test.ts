import { describe, expect, it } from 'vitest'
import { AGENT_KINDS, agentCommand } from './agents'

describe('agentCommand', () => {
  it('asks for access with the client name', () => {
    expect(agentCommand('codex', 'connect')).toBe('snowy connect codex')
  })

  it('gives each agent its own MCP command with the same client name', () => {
    for (const kind of AGENT_KINDS) {
      expect(agentCommand(kind.id, 'mcp')).toContain(`snowy mcp --client ${kind.id}`)
    }
  })

  it('returns null for an unknown agent', () => {
    expect(agentCommand('nope', 'connect')).toBeNull()
    expect(agentCommand('nope', 'mcp')).toBeNull()
  })
})
