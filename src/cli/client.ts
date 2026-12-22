import { readFileSync } from 'node:fs'
import net from 'node:net'
import { clientKeyPath, lineSplitter, socketPath } from '../shared/socket'
import type { WireResponse } from '../shared/tools'

function dial(): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const conn = net.connect(socketPath())
    conn.once('connect', () => resolve(conn))
    conn.once('error', () => reject(new Error('snowy is not running. Open the snowy app first.')))
  })
}

export function readKey(client: string): string {
  try {
    return readFileSync(clientKeyPath(client), 'utf8').trim()
  } catch {
    throw new Error(`No key for "${client}". Run: snowy connect ${client}`)
  }
}

/** One request on a fresh connection. Used by `snowy connect`, before any key exists. */
export async function requestOnce(tool: string, args: unknown): Promise<WireResponse> {
  const client = new Socket(await dial())
  try {
    return await client.send(tool, args)
  } finally {
    client.close()
  }
}

class Socket {
  private pending = new Map<number, (response: WireResponse) => void>()
  private nextId = 1
  onClose: () => void = () => undefined
  /** What a call that has no reply gets when the connection closes. */
  failure = 'Connection to snowy closed'

  constructor(private conn: net.Socket) {
    const feed = lineSplitter((line) => {
      try {
        const response = JSON.parse(line) as WireResponse
        this.pending.get(response.id)?.(response)
        this.pending.delete(response.id)
      } catch {
        // ignore a line that is not JSON
      }
    })
    conn.on('data', (chunk) => {
      try {
        feed(chunk)
      } catch {
        this.failure = 'The reply from snowy is too big.'
        conn.destroy()
      }
    })
    conn.on('close', () => {
      for (const [id, resolve] of this.pending) resolve({ id, ok: false, error: this.failure })
      this.pending.clear()
      this.onClose()
    })
    conn.on('error', () => undefined)
  }

  send(tool: string, args: unknown): Promise<WireResponse> {
    return new Promise((resolve) => {
      const id = this.nextId++
      this.pending.set(id, resolve)
      this.conn.write(JSON.stringify({ id, tool, args }) + '\n')
    })
  }

  close(): void {
    this.conn.destroy()
  }
}

/** A signed-in connection. It dials again after a drop, so a long MCP session survives a snowy restart. */
export class SnowyClient {
  /** The promise and not the socket, so calls that start together share one connection. */
  private opening: Promise<Socket> | null = null

  constructor(
    private client: string,
    private session?: string
  ) {}

  private open(): Promise<Socket> {
    this.opening ??= this.signIn().catch((error: unknown) => {
      this.opening = null
      throw error
    })
    return this.opening
  }

  private async signIn(): Promise<Socket> {
    // Read before the dial, so a missing key leaves no connection behind.
    const key = readKey(this.client)
    const socket = new Socket(await dial())
    const hello = await socket.send('hello', { client: this.client, key, session: this.session })
    if (!hello.ok) {
      socket.close()
      throw new Error(hello.error)
    }
    socket.failure = 'Connection to snowy closed. Call action_status before you repeat an action.'
    socket.onClose = () => {
      this.opening = null
    }
    return socket
  }

  async call(tool: string, args: unknown): Promise<WireResponse> {
    return (await this.open()).send(tool, args)
  }

  close(): void {
    void this.opening?.then(
      (socket) => socket.close(),
      () => undefined
    )
  }
}
