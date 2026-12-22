import { ipcRenderer } from 'electron'
import type { DeviceFailure, DeviceFrame, DevicesApi } from '../shared/devices'

export function listen<T>(channel: string, cb: (value: T) => void): () => void {
  const handler = (_e: unknown, value: T) => cb(value)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

export const devicesApi: DevicesApi = {
  list: () => ipcRenderer.invoke('devices:list'),
  boot: (id) => ipcRenderer.invoke('devices:boot', id),
  shutdown: (id) => ipcRenderer.invoke('devices:shutdown', id),
  watch: (id) => ipcRenderer.invoke('devices:watch', id),
  tap: (id, x, y) => ipcRenderer.invoke('devices:tap', id, x, y),
  swipe: (id, x1, y1, x2, y2, ms) => ipcRenderer.invoke('devices:swipe', id, x1, y1, x2, y2, ms),
  key: (id, key) => ipcRenderer.invoke('devices:key', id, key),
  onFrame: (cb) => listen<DeviceFrame>('devices:frame', cb),
  onFailure: (cb) => listen<DeviceFailure>('devices:failure', cb)
}
