import { contextBridge, ipcRenderer } from 'electron'
import type { AppState, SnowyApi } from '../shared/types'

const api: SnowyApi = {
  getState: () => ipcRenderer.invoke('state'),
  onState(cb) {
    const handler = (_e: unknown, state: AppState) => cb(state)
    ipcRenderer.on('state', handler)
    return () => ipcRenderer.removeListener('state', handler)
  },
  open: (input, profileId, groupId, reuse) => ipcRenderer.send('open', input, profileId, groupId, reuse),
  activate: (tabId) => ipcRenderer.send('activate', tabId),
  close: (tabId) => ipcRenderer.send('close', tabId),
  reopen: (profileId, count) => ipcRenderer.send('reopen', profileId, count),
  navigate: (tabId, input) => ipcRenderer.send('navigate', tabId, input),
  back: (tabId) => ipcRenderer.send('back', tabId),
  forward: (tabId) => ipcRenderer.send('forward', tabId),
  reload: (tabId) => ipcRenderer.send('reload', tabId),
  resumeAgents: () => ipcRenderer.send('resume-agents')
}

contextBridge.exposeInMainWorld('snowy', api)
