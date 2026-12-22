import { EventEmitter } from 'node:events'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

type Encoder = { gone: boolean; crashed: boolean; webContents: EventEmitter }
const fake = vi.hoisted(() => ({ encoders: [] as Encoder[], ipc: undefined as unknown as EventEmitter }))
vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events')
  fake.ipc = new Emitter()
  class BrowserWindow extends Emitter {
    gone = false
    crashed = false
    webContents = Object.assign(new Emitter(), {
      // A live encoder page answers a stop with its last sample.
      send: (channel: string) => {
        if (channel !== 'recorder:stop' || this.crashed) return
        fake.ipc.emit('recorder:format', { sender: this.webContents }, { width: 2, height: 2, avcC: new Uint8Array([1]) })
        fake.ipc.emit('recorder:sample', { sender: this.webContents }, { data: new Uint8Array([1, 2, 3]), atMs: 0, key: true })
        fake.ipc.emit('recorder:finished', { sender: this.webContents })
      }
    })
    constructor() {
      super()
      fake.encoders.push(this)
    }
    loadFile = () => new Promise<void>((resolve) => setTimeout(resolve, 20))
    isDestroyed = () => this.gone
    destroy() {
      this.gone = true
      this.emit('closed')
    }
  }
  return { BrowserWindow, ipcMain: fake.ipc }
})

import { Recorder } from './recorder'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'snowy-rec-'))
  fake.encoders = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function setup() {
  let closed = false
  const wc = Object.assign(new EventEmitter(), {
    getURL: () => {
      // Electron throws for a destroyed page.
      if (closed) throw new TypeError('Object has been destroyed')
      return 'https://a.test/'
    },
    isDestroyed: () => closed,
    close: () => {
      closed = true
      wc.emit('destroyed')
    },
    capturePage: async () => ({ isEmpty: () => true })
  })
  const saved: (string | null)[] = []
  const recorder = new Recorder({ recordingsDir: () => dir, onSaved: (path) => saved.push(path), onChange: () => undefined })
  return { wc, saved, recorder }
}

it('quits while a recording starts, without a loop that blocks the main process', async () => {
  const { wc, recorder } = setup()
  void recorder.start(wc as never, 't1')
  // The before-quit handler of src/main/index.ts. app.quit() runs it in the same tick.
  let rounds = 0
  const quit = () => {
    if (!recorder.busy || rounds >= 10_000) return
    rounds += 1
    void recorder.stop().finally(quit)
  }
  quit()
  await wait(60)
  expect(rounds).toBeLessThan(5)
  expect(recorder.busy).toBe(false)
})

it('calls off a recording that is stopped while it starts', async () => {
  const { wc, recorder, saved } = setup()
  void recorder.start(wc as never, 't1')
  await recorder.stop()
  expect(recorder.busy).toBe(false)
  expect(fake.encoders[0]?.gone).toBe(true)
  expect(saved).toEqual([])
})

it('closes the encoder when the tab closes during the start', async () => {
  const { wc, recorder } = setup()
  const started = recorder.start(wc as never, 't1')
  wc.close()
  await started
  expect(fake.encoders[0]?.gone).toBe(true)
  expect(recorder.busy).toBe(false)
})

it('saves the file when the recording is stopped', async () => {
  const { wc, recorder, saved } = setup()
  void recorder.start(wc as never, 't1')
  await wait(50)
  await recorder.stop()
  expect(readdirSync(dir)).toHaveLength(1)
  expect(saved).toEqual([join(dir, readdirSync(dir)[0]!)])
})

it('ends the recording with a failure when the encoder page dies', async () => {
  const { wc, recorder, saved } = setup()
  void recorder.start(wc as never, 't1')
  await wait(50)
  const encoder = fake.encoders[0]!
  fake.ipc.emit('recorder:sample', { sender: encoder.webContents }, { data: new Uint8Array([1]), atMs: 0, key: true })
  encoder.crashed = true
  encoder.webContents.emit('render-process-gone')
  await wait(50)
  expect(recorder.state()).toBeNull()
  expect(recorder.busy).toBe(false)
  expect(saved).toEqual([null])
})
