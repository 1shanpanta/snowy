import type { AppState } from '../shared/types'

let current: AppState | null = null
let started = false
const listeners = new Set<() => void>()

function publish(next: AppState): void {
  current = next
  listeners.forEach((listener) => listener())
}

function start(): void {
  started = true
  window.snowy.onState(publish)
  void window.snowy.getState().then((initial) => {
    if (initial && !current) publish(initial)
  })
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!started) start()
  return () => listeners.delete(listener)
}

export const getSnapshot = (): AppState | null => current
