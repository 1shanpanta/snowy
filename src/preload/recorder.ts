import { contextBridge, ipcRenderer } from 'electron'
import type { RecorderApi } from '../shared/recording'

const api: RecorderApi = {
  onFrame: (cb) => ipcRenderer.on('recorder:frame', (_e, jpeg: Uint8Array<ArrayBuffer>, w: number, h: number) => cb(jpeg, w, h)),
  onStop: (cb) => ipcRenderer.on('recorder:stop', () => cb()),
  chunk: (data) => ipcRenderer.send('recorder:chunk', data),
  finished: () => ipcRenderer.send('recorder:finished'),
  failed: (message) => ipcRenderer.send('recorder:failed', message)
}

contextBridge.exposeInMainWorld('snowyRecorder', api)
