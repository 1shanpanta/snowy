#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import { parseToolArgs } from '../shared/args'
import { splitImage } from '../shared/image'
import { clientKeyPath, CWD_MAX } from '../shared/socket'
import { isTool, toolDef, TOOLS, type ToolName } from '../shared/tools'
import { runMcp } from '../mcp'
import { requestOnce, SnowyClient } from './client'

const USAGE = `snowy: drive the snowy browser from a terminal or an agent.

  snowy connect <client> [--profiles work,personal]   ask the user for access (one time)
  snowy revoke <client>                                remove its access and close its connections
  snowy mcp --client <client>                          serve the tools over stdio MCP
  snowy tools                                          list the tools
  snowy <tool> key=value ... [--client <client>]       call a tool, print JSON

mcp and tool calls take --session <id> (or SNOWY_SESSION). Each session has its own tabs and approvals.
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

/** A command line that is typed wrong. It ends with exit code 2 before anything is sent. */
class UsageError extends Error {}

/** Takes `--flag value` or `--flag=value` out of the words. */
function takeFlag(words: string[], flag: string): string | undefined {
  const at = words.findIndex((word) => word === flag || word.startsWith(`${flag}=`))
  if (at < 0) return undefined
  const joined = words[at] !== flag
  const value = joined ? words[at]!.slice(flag.length + 1) : words[at + 1]
  if (!value || (!joined && value.startsWith('--'))) throw new UsageError(`${flag} needs a value. Run: snowy help`)
  words.splice(at, joined ? 1 : 2)
  return value
}

/** A flag nobody took is a typing error, and to go on without it could ask for more access than the user meant. */
function refuseFlags(words: string[]): void {
  const flag = words.find((word) => word.startsWith('--'))
  if (flag) throw new UsageError(`Unknown flag ${flag}. Run: snowy help`)
}

/** The keys a tool takes, such as `(tabId, url, wait?)`. */
function keysOf(name: string): string {
  const keys = Object.entries(toolDef(name as ToolName).input).map(([key, field]) => (z.safeParse(field, undefined).success ? `${key}?` : key))
  return keys.length > 0 ? ` (${keys.join(', ')})` : ''
}

function readArgs(tool: ToolName, words: string[]): Record<string, unknown> {
  try {
    return parseToolArgs(tool, words)
  } catch (error) {
    throw new UsageError((error as Error).message)
  }
}

async function main(argv: string[]): Promise<number> {
  const words = [...argv]
  const command = words.shift()
  if (!command || command === 'help' || command === '--help' || words.includes('--help')) {
    console.log(USAGE)
    return 0
  }
  const session = takeFlag(words, '--session') || process.env['SNOWY_SESSION'] || undefined
  const client = takeFlag(words, '--client') ?? process.env['SNOWY_CLIENT'] ?? 'cli'
  const profiles = command === 'connect' ? takeFlag(words, '--profiles') : undefined
  refuseFlags(words)

  if (command === 'tools') {
    for (const [name, def] of Object.entries(TOOLS)) console.log(`${name.padEnd(18)}${def.description}${keysOf(name)}`)
    return 0
  }

  if (command === 'connect') {
    const [name, ...more] = words
    // A name with a space would else ask for access as its first word.
    if (!name || more.length > 0) {
      console.error('Usage: snowy connect <client> [--profiles work,personal]')
      return 2
    }
    console.log('Waiting for the user to answer the box in snowy...')
    const response = await requestOnce('connect', {
      client: name,
      from: { cwd: process.cwd().slice(-CWD_MAX), parent: parentName() },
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
    const [name, ...more] = words
    if (!name || more.length > 0) {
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
    await runMcp(client, session)
    return 0
  }

  if (!isTool(command)) {
    console.error(`Unknown command "${command}". Run: snowy help`)
    return 2
  }
  // The ids an agent puts in its shell. Both are set when one agent started the other.
  const agentIds = [process.env['CLAUDE_CODE_SESSION_ID'], process.env['CODEX_THREAD_ID']].filter(Boolean).join('.')
  const args = readArgs(command, words)
  const snowy = new SnowyClient(client, session ?? (agentIds || undefined))
  try {
    const response = await snowy.call(command, args)
    if (!response.ok) {
      console.log(JSON.stringify({ error: response.error }, null, 2))
      return 1
    }
    const { rest, image } = splitImage(response.result)
    // A saved picture has a file already.
    if (image && !(rest as { path?: string }).path) {
      // The CLI prints text, so the picture goes to a user-only file and the JSON names it.
      const dir = mkdtempSync(join(tmpdir(), 'snowy-shot-'))
      const file = join(dir, 'screenshot.jpg')
      writeFileSync(file, Buffer.from(image, 'base64'), { mode: 0o600 })
      console.log(JSON.stringify({ ...(rest as object), file }, null, 2))
      return 0
    }
    console.log(JSON.stringify(rest, null, 2))
    return 0
  } finally {
    snowy.close()
  }
}

// The exit code is set and not forced, so a long answer on a pipe is written out in full.
main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code
  },
  (error: Error) => {
    console.error(error.message)
    process.exitCode = error instanceof UsageError ? 2 : 1
  }
)
