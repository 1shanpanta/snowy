import { contextBridge, ipcRenderer } from 'electron'
import type { RecorderApi } from '../shared/recording'

const api: RecorderApi = {
  onFrame: (cb) =>
    ipcRenderer.on('recorder:frame', (_e, jpeg: Uint8Array<ArrayBuffer>, w: number, h: number, atMs: number) => cb(jpeg, w, h, atMs)),
  onStop: (cb) => ipcRenderer.on('recorder:stop', () => cb()),
  format: (format) => ipcRenderer.send('recorder:format', format),
  sample: (sample) => ipcRenderer.send('recorder:sample', sample),
  finished: () => ipcRenderer.send('recorder:finished'),
  failed: (message) => ipcRenderer.send('recorder:failed', message)
}

contextBridge.exposeInMainWorld('snowyRecorder', api)
