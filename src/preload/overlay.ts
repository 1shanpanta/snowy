import { contextBridge, ipcRenderer } from 'electron'
import type { AgentEvent, OverlayApi } from '../shared/types'

const api: OverlayApi = {
  onEvent: (cb) => ipcRenderer.on('agent-event', (_e, event: AgentEvent) => cb(event))
}

contextBridge.exposeInMainWorld('snowyOverlay', api)
