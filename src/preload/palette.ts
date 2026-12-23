import { contextBridge, ipcRenderer } from 'electron'
import type { PaletteApi } from '../shared/palette'

const api: PaletteApi = {
  run: (action) => ipcRenderer.send('palette:run', action),
  close: () => ipcRenderer.send('palette:close'),
  search: (query) => ipcRenderer.invoke('palette:search', query)
}

contextBridge.exposeInMainWorld('snowyPalette', api)
