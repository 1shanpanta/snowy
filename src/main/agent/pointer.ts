import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import type { AgentEvent } from '../../shared/types'

const bus = new EventEmitter()
let watched: (wcId: number) => boolean = () => false

/** The window code says which tabs the user is looking at. Only those get a visible pointer. */
export function setWatched(fn: (wcId: number) => boolean): void {
  watched = fn
}

export const isWatched = (wc: WebContents): boolean => watched(wc.id)

export function onAgentEvent(cb: (wcId: number, event: AgentEvent) => void): void {
  bus.on('event', cb)
}

/** Page zoom changes how far a page pixel is from the page edge, so scale before drawing. */
export function emitAgentEvent(wc: WebContents, event: AgentEvent): void {
  const zoom = wc.getZoomFactor()
  const scaled = event.kind === 'move' ? { ...event, x: event.x * zoom, y: event.y * zoom } : event
  bus.emit('event', wc.id, scaled)
}
