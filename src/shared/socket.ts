import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const MAX_LINE = 1_000_000

export function socketPath(): string {
  return process.env['SNOWY_SOCKET'] ?? join(homedir(), 'Library', 'Application Support', 'snowy', 'agent.sock')
}

/** Where `snowy connect` keeps the key of one client. The folder is user-only. */
export function clientKeyPath(client: string): string {
  return join(dirname(socketPath()), 'clients', `${client}.key`)
}

/** Splits a byte stream into lines. A line over 1 MB throws, so a bad peer cannot grow memory. */
export function lineSplitter(onLine: (line: string) => void): (chunk: Buffer | string) => void {
  let buffer = ''
  return (chunk) => {
    buffer += chunk.toString()
    for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
      const line = buffer.slice(0, at)
      buffer = buffer.slice(at + 1)
      if (line) onLine(line)
    }
    if (buffer.length > MAX_LINE) throw new Error('Message too long')
  }
}
