import { contextBridge, ipcRenderer } from 'electron'
import type { PromptApi } from '../shared/types'

const api: PromptApi = {
  answer: (allow) => ipcRenderer.send('prompt:answer', allow === true),
  submitSecret: (value) => ipcRenderer.send('prompt:secret', value)
}

contextBridge.exposeInMainWorld('snowyPrompt', api)
