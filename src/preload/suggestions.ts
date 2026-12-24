import { contextBridge, ipcRenderer } from 'electron'
import type { SuggestionData, SuggestionsApi } from '../shared/suggestions'

const api: SuggestionsApi = {
  onData: (cb) => void ipcRenderer.on('suggestions:data', (_e, data: SuggestionData) => cb(data)),
  drawn: (height) => ipcRenderer.send('suggestions:drawn', height),
  hover: (id) => ipcRenderer.send('suggestions:hover', id),
  pick: (id, newTab) => ipcRenderer.send('suggestions:pick', id, newTab)
}

contextBridge.exposeInMainWorld('snowySuggestions', api)
