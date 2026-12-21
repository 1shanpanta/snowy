#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { parseToolArgs } from '../shared/args'
import { clientKeyPath } from '../shared/socket'
import { isTool, TOOLS } from '../shared/tools'
import { runMcp } from '../mcp'
import { requestOnce, SnowyClient } from './client'

const USAGE = `snowy: drive the snowy browser from a terminal or an agent.

  snowy connect <client> [--profiles work,personal]   ask the user for access (one time)
  snowy revoke <client>                                remove its access and close its connections
  snowy mcp --client <client>                          serve the tools over stdio MCP
  snowy tools                                          list the tools
  snowy <tool> key=value ... [--client <client>]       call a tool, print JSON
`

/** The program that started this command, for the approval box. */
function parentName(): string {
  try {
    const name = execFileSync('ps', ['-o', 'comm=', '-p', String(process.ppid)], { encoding: 'utf8' }).trim()
    return `${basename(name)} (PID ${process.ppid})`
  } catch {
    return 'unknown'
  }
}

function takeFlag(words: string[], flag: string): string | undefined {
  const at = words.indexOf(flag)
  if (at < 0) return undefined
  const value = words[at + 1]
  words.splice(at, value === undefined ? 1 : 2)
  return value
}

async function main(argv: string[]): Promise<number> {
  const words = [...argv]
  const command = words.shift()
  const client = takeFlag(words, '--client') ?? process.env['SNOWY_CLIENT'] ?? 'cli'

  if (!command || command === 'help' || command === '--help') {
    console.log(USAGE)
    return 0
  }

  if (command === 'tools') {
    for (const [name, def] of Object.entries(TOOLS)) console.log(`${name.padEnd(14)}${def.description}`)
    return 0
  }

  if (command === 'connect') {
    const profiles = takeFlag(words, '--profiles')
    const name = words[0]
    if (!name) {
      console.error('Usage: snowy connect <client> [--profiles work,personal]')
      return 2
    }
    console.log('Waiting for the user to answer the box in snowy...')
    const response = await requestOnce('connect', {
      client: name,
      from: { cwd: process.cwd(), parent: parentName() },
      ...(profiles ? { profiles: profiles.split(',') } : {})
    })
    if (!response.ok) {
      console.error(response.error)
      return 1
    }
    const grant = response.result as { key: string; profiles: string[]; expiresAt: number }
    const path = clientKeyPath(name)
    mkdirSync(dirname(path), { recursive: true })
    chmodSync(dirname(path), 0o700)
    writeFileSync(path, grant.key + '\n', { mode: 0o600 })
    console.log(`Connected as "${name}" to ${grant.profiles.join(', ')} until ${new Date(grant.expiresAt).toLocaleString()}.`)
    console.log(`MCP command for an agent: snowy mcp --client ${name}`)
    return 0
  }

  if (command === 'revoke') {
    const name = words[0]
    if (!name) {
      console.error('Usage: snowy revoke <client>')
      return 2
    }
    const response = await requestOnce('revoke', { client: name })
    if (!response.ok) {
      console.error(response.error)
      return 1
    }
    rmSync(clientKeyPath(name), { force: true })
    console.log(
      (response.result as { revoked: boolean }).revoked
        ? `Revoked "${name}". Its open connections are closed.`
        : `"${name}" had no access.`
    )
    return 0
  }

  if (command === 'mcp') {
    await runMcp(client)
    return -1
  }

  if (!isTool(command)) {
    console.error(`Unknown command "${command}". Run: snowy help`)
    return 2
  }
  const snowy = new SnowyClient(client)
  try {
    const response = await snowy.call(command, parseToolArgs(command, words))
    console.log(JSON.stringify(response.ok ? response.result : { error: response.error }, null, 2))
    return response.ok ? 0 : 1
  } finally {
    snowy.close()
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code >= 0) process.exit(code)
  },
  (error: Error) => {
    console.error(error.message)
    process.exit(1)
  }
)
