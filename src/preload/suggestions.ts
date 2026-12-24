import { contextBridge, ipcRenderer } from 'electron'
import type { SuggestionData, SuggestionsApi } from '../shared/suggestions'

const api: SuggestionsApi = {
  onData: (cb) => void ipcRenderer.on('suggestions:data', (_e, data: SuggestionData) => cb(data)),
  drawn: (height) => ipcRenderer.send('suggestions:drawn', height),
  hover: (index) => ipcRenderer.send('suggestions:hover', index),
  pick: (index, newTab) => ipcRenderer.send('suggestions:pick', index, newTab)
}

contextBridge.exposeInMainWorld('snowySuggestions', api)
