import { beforeEach, describe, expect, it, vi } from 'vitest'

type Handler = (e: { sender: { id: number } }, value?: unknown) => void

const mocks = vi.hoisted(() => ({
  handlers: {} as Record<string, Handler>,
  windows: [] as { webContents: { id: number }; closed: boolean; close(): void }[]
}))

vi.mock('electron', () => {
  class BrowserWindow {
    webContents: { id: number }
    closed = false
    private listeners = new Map<string, (() => void)[]>()
    constructor() {
      this.webContents = { id: mocks.windows.length + 1 }
      mocks.windows.push(this)
    }
    on(event: string, cb: () => void) {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), cb])
    }
    once = this.on
    fire(event: string) {
      for (const cb of this.listeners.get(event) ?? []) cb()
    }
    close() {
      this.closed = true
      this.fire('closed')
    }
    isDestroyed = () => this.closed
    loadFile = async () => undefined
    loadURL = async () => undefined
    setAlwaysOnTop = () => undefined
    setVisibleOnAllWorkspaces = () => undefined
    showInactive = () => undefined
  }
  return { BrowserWindow, ipcMain: { on: (channel: string, fn: Handler) => (mocks.handlers[channel] = fn) } }
})

import type { PromptData } from '../shared/types'
import { askSecret, askUser } from './prompt'

const secretData: PromptData = { kind: 'secret', client: 'claude', site: 'a.test', field: 'Token', label: 'Token' }
const writeData: PromptData = { kind: 'write', client: 'claude', what: 'x', sites: [], minutes: 10, guard: null, device: null, from: null, sensitive: null }
const from = (id: number) => ({ sender: { id } })

beforeEach(() => {
  mocks.windows.length = 0
})

describe('secret card', () => {
  it('resolves with the value the card sends, and closes', async () => {
    const asked = askSecret(secretData, new AbortController().signal)
    mocks.handlers['prompt:secret']!(from(1), 'hunter2')
    expect(await asked).toBe('hunter2')
    expect(mocks.windows[0]?.closed).toBe(true)
  })

  it('resolves null when the user cancels, which sends a plain answer', async () => {
    const asked = askSecret(secretData, new AbortController().signal)
    mocks.handlers['prompt:answer']!(from(1), false)
    expect(await asked).toBeNull()
  })

  it('never turns an Allow from the card into a value', async () => {
    const asked = askSecret(secretData, new AbortController().signal)
    mocks.handlers['prompt:answer']!(from(1), true)
    expect(await asked).toBeNull()
  })

  it('ignores a value from another window, an empty value and one over the limit', async () => {
    const asked = askSecret(secretData, new AbortController().signal)
    mocks.handlers['prompt:secret']!(from(99), 'stolen')
    mocks.handlers['prompt:secret']!(from(1), '')
    mocks.handlers['prompt:secret']!(from(1), 'x'.repeat(4097))
    mocks.handlers['prompt:secret']!(from(1), 42)
    mocks.handlers['prompt:secret']!(from(1), 'real')
    expect(await asked).toBe('real')
  })

  it('resolves null when the window closes or the agent goes away', async () => {
    const closed = askSecret(secretData, new AbortController().signal)
    mocks.windows[0]!.close()
    expect(await closed).toBeNull()

    const gone = new AbortController()
    const away = askSecret(secretData, gone.signal)
    gone.abort()
    expect(await away).toBeNull()
  })
})

describe('allow card', () => {
  it('resolves true only on an explicit allow', async () => {
    const asked = askUser(writeData, new AbortController().signal)
    mocks.handlers['prompt:secret']!(from(1), 'nope')
    mocks.handlers['prompt:answer']!(from(1), true)
    expect(await asked).toBe(true)
  })

  it('opens no card for an agent that already left', async () => {
    const gone = new AbortController()
    gone.abort()
    expect(await askUser(writeData, gone.signal)).toBe(false)
    expect(mocks.windows).toEqual([])
  })

  it('resolves false on a deny and on a close', async () => {
    const denied = askUser(writeData, new AbortController().signal)
    mocks.handlers['prompt:answer']!(from(1), false)
    expect(await denied).toBe(false)
    const closed = askUser(writeData, new AbortController().signal)
    mocks.windows[1]!.close()
    expect(await closed).toBe(false)
  })
})
