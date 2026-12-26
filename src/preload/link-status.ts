import { contextBridge, ipcRenderer } from 'electron'
import type { LinkStatusApi, LinkStatusData } from '../shared/types'

const api: LinkStatusApi = {
  onStatus: (cb) => ipcRenderer.on('link-status', (_e, data: LinkStatusData) => cb(data))
}

contextBridge.exposeInMainWorld('snowyLinkStatus', api)
