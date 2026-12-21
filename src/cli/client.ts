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

  constructor(private conn: net.Socket) {
    conn.on(
      'data',
      lineSplitter((line) => {
        try {
          const response = JSON.parse(line) as WireResponse
          this.pending.get(response.id)?.(response)
          this.pending.delete(response.id)
        } catch {
          // ignore a line that is not JSON
        }
      })
    )
    conn.on('close', () => {
      for (const [id, resolve] of this.pending) resolve({ id, ok: false, error: 'Connection to snowy closed' })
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
  private socket: Socket | null = null

  constructor(private client: string) {}

  private async open(): Promise<Socket> {
    if (this.socket) return this.socket
    const socket = new Socket(await dial())
    const hello = await socket.send('hello', { client: this.client, key: readKey(this.client) })
    if (!hello.ok) {
      socket.close()
      throw new Error(hello.error)
    }
    socket.onClose = () => {
      if (this.socket === socket) this.socket = null
    }
    this.socket = socket
    return socket
  }

  async call(tool: string, args: unknown): Promise<WireResponse> {
    return (await this.open()).send(tool, args)
  }

  close(): void {
    this.socket?.close()
  }
}
