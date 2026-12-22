import type { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { SnowyApi } from '../shared/types'

const fake = vi.hoisted(() => ({ api: {} as Record<string, unknown>, emit: (() => {}) as (text: string) => void }))

vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events')
  const ipcRenderer = Object.assign(new Emitter() as EventEmitter, { invoke: async () => null, send: () => undefined })
  fake.emit = (text) => void ipcRenderer.emit('notice', {}, text)
  return {
    ipcRenderer,
    contextBridge: { exposeInMainWorld: (name: string, api: unknown) => void (fake.api[name] = api) }
  }
})

it('keeps a notice that arrives before the window listens, and gives it once', async () => {
  await import('./index')
  const api = fake.api['snowy'] as SnowyApi
  fake.emit('a file could not be read')
  const seen: string[] = []
  api.onNotice((text) => seen.push(text))()
  fake.emit('nobody listens')
  api.onNotice((text) => seen.push(text))
  expect(seen).toEqual(['a file could not be read'])
})
