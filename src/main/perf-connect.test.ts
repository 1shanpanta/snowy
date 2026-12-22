import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, it } from 'vitest'

/** Runs a copy of perf.mjs against fakes of `open`, `osascript` and `pgrep`. No real app starts. */
it('perf.mjs exits 2 and removes its data folder when `snowy connect` fails', async () => {
  const base = mkdtempSync('/tmp/sp-')
  const [bin, tmp, scripts, out] = ['bin', 't', 'scripts', 'out/main'].map((name) => join(base, name)) as [string, string, string, string]
  for (const dir of [bin, tmp, scripts, out]) mkdirSync(dir, { recursive: true })
  for (const file of ['perf.mjs', 'perf-lib.mjs', 'perf-budgets.json']) copyFileSync(join('scripts', file), join(scripts, file))
  writeFileSync(join(out, 'snowy.js'), "setTimeout(() => { console.error('denied'); process.exit(1) }, 200)")

  // Just enough of the DevTools protocol: one page, and `true` for every evaluate.
  const server = createServer((_req, res) => {
    const { port } = server.address() as AddressInfo
    res.end(JSON.stringify([{ title: 'snowy', url: 'index.html', webSocketDebuggerUrl: `ws://127.0.0.1:${port}/` }]))
  })
  server.on('upgrade', (req, socket) => {
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    socket.on('error', () => undefined)
    let id = 0
    socket.on('data', (data: Buffer) => {
      if ((data[0]! & 15) !== 1) return void socket.end()
      const answer = Buffer.from(JSON.stringify({ id: ++id, result: { result: { value: true } } }))
      socket.write(Buffer.concat([Buffer.from([0x81, answer.length]), answer]))
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo

  const tool = (name: string, body: string) => writeFileSync(join(bin, name), `#!${process.execPath}\n${body}`, { mode: 0o755 })
  tool('osascript', "console.log('1 Finder')")
  tool('pgrep', 'process.exit(1)')
  tool(
    'open',
    `const dir = process.argv.find((a) => a.startsWith('--user-data-dir=')).slice(16)
require('fs').writeFileSync(dir + '/DevToolsActivePort', '${port}\\n/x')`
  )
  try {
    const child = spawn(process.execPath, [join(scripts, 'perf.mjs'), '--app', base], {
      env: { ...process.env, PATH: `${bin}:${process.env['PATH']}`, TMPDIR: tmp }
    })
    let log = ''
    child.stderr.on('data', (data: Buffer) => (log += data.toString()))
    const code = await new Promise((done) => child.once('exit', done))
    expect(log).toContain('denied')
    expect({ code, left: readdirSync(tmp).filter((name) => name.startsWith('snowy-perf-')).length }).toEqual({ code: 2, left: 0 })
  } finally {
    server.closeAllConnections()
    server.close()
    rmSync(base, { recursive: true, force: true })
  }
}, 30_000)
