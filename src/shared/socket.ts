import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

export const MAX_LINE = 1_000_000
/** How much of the folder `snowy connect` runs in goes on the card. */
export const CWD_MAX = 300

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
  // A chunk can end inside a multibyte character. The decoder holds the first bytes for the next one.
  const decoder = new StringDecoder('utf8')
  return (chunk) => {
    buffer += typeof chunk === 'string' ? chunk : decoder.write(chunk)
    for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
      const line = buffer.slice(0, at)
      buffer = buffer.slice(at + 1)
      if (line) onLine(line)
    }
    if (buffer.length > MAX_LINE) throw new Error('Message too long')
  }
}
