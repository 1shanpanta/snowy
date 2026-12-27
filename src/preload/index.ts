import { contextBridge, ipcRenderer } from 'electron'
import type { SuggestionEvent } from '../shared/suggestions'
import type { AppState, SnowyApi } from '../shared/types'
import { devicesApi, listen } from './devices'

// The window mounts its notice listener late, so a notice sent at start waits here for it.
let early: string | undefined
const keepEarly = (_e: unknown, text: string) => (early = text)
ipcRenderer.on('notice', keepEarly)

const api: SnowyApi = {
  getState: () => ipcRenderer.invoke('state'),
  onState: (cb) => listen<AppState>('state', cb),
  open: (input, profileId, groupId, reuse, behind) => ipcRenderer.send('open', input, profileId, groupId, reuse, behind),
  activate: (tabId) => ipcRenderer.send('activate', tabId),
  close: (tabId) => ipcRenderer.send('close', tabId),
  reopen: (profileId, count) => ipcRenderer.send('reopen', profileId, count),
  navigate: (tabId, input) => ipcRenderer.send('navigate', tabId, input),
  back: (tabId) => ipcRenderer.send('back', tabId),
  forward: (tabId) => ipcRenderer.send('forward', tabId),
  reload: (tabId) => ipcRenderer.send('reload', tabId),
  stop: (tabId) => ipcRenderer.send('stop', tabId),
  historyMenu: (tabId, back) => ipcRenderer.send('history-menu', tabId, back),
  siteMenu: (x, y) => ipcRenderer.send('site-menu', x, y),
  waitForPage: (tabId) => ipcRenderer.send('page-wait', tabId),
  copyQuestion: (id, block) => ipcRenderer.invoke('question-copy', id, block),
  openUpdate: () => ipcRenderer.send('update-open'),
  commandState: () => ipcRenderer.invoke('command-state'),
  installCommand: () => ipcRenderer.invoke('command-install'),
  copyPathCommand: () => ipcRenderer.invoke('command-path-copy'),
  copyAgentCommand: (kind, step) => ipcRenderer.invoke('agent-command-copy', kind, step),
  moveTab: (tabId, beforeId) => ipcRenderer.send('tab-move', tabId, beforeId),
  setTabMuted: (tabId, muted) => ipcRenderer.send('tab-mute', tabId, muted),
  resumeAgents: () => ipcRenderer.send('resume-agents'),
  setHome: (open) => ipcRenderer.send('home', open),
  setDevices: (open) => ipcRenderer.send('devices-open', open),
  setSidebar: (shown) => ipcRenderer.send('sidebar', shown),
  setLook: (look) => ipcRenderer.send('look', look.wallpaper, look.colors),
  pickWallpaper: () => ipcRenderer.send('look-picture'),
  ownWallpaper: () => ipcRenderer.invoke('look-picture-bytes'),
  focusPage: () => ipcRenderer.send('focus-page'),
  answerQuestion: (id, reply) => ipcRenderer.send('answer-question', id, reply),
  openHelp: (questionId) => ipcRenderer.send('help-open', questionId),
  toggleTakeover: () => ipcRenderer.send('takeover'),
  openMention: (id, behind) => ipcRenderer.send('mention-open', id, behind),
  activity: () => ipcRenderer.invoke('activity'),
  saveActivity: () => ipcRenderer.send('activity-save'),
  stopAgent: (client, stop) => ipcRenderer.send('agent-stop', client, stop),
  continueAgent: (client) => ipcRenderer.send('agent-continue', client),
  revokeAgent: (client) => ipcRenderer.send('agent-revoke', client),
  addAgentSpace: (client, profileId) => ipcRenderer.send('agent-add-space', client, profileId),
  filesRoots: () => ipcRenderer.invoke('files:roots'),
  filesAddRoot: () => ipcRenderer.invoke('files:add-root'),
  filesRemoveRoot: (root) => ipcRenderer.invoke('files:remove-root', root),
  filesList: (dir) => ipcRenderer.invoke('files:list', dir),
  filesSearch: (root, query) => ipcRenderer.invoke('files:search', root, query),
  openFile: (path) => ipcRenderer.send('files:open', path),
  reveal: (path) => ipcRenderer.send('files:reveal', path),
  dismissToast: (id) => ipcRenderer.send('toast:dismiss', id),
  downloads: () => ipcRenderer.invoke('downloads'),
  onDownloads: (cb) => listen('downloads', cb),
  onShowDownloads: (cb) => listen('downloads:show', () => cb()),
  download: (id, action) => ipcRenderer.send('download', id, action),
  clearDownloads: () => ipcRenderer.send('downloads:clear'),
  filesMenu: (path, compareFirst) => ipcRenderer.send('files:menu', path, compareFirst),
  onFilesCompare: (cb) => listen<string | null>('files:compare-first', cb),
  filesDrag: (path) => ipcRenderer.send('files:drag', path),
  bookmarksList: () => ipcRenderer.invoke('bookmarks:list'),
  bookmarksImportMenu: () => ipcRenderer.send('bookmarks:import-menu'),
  toggleBookmark: () => ipcRenderer.send('bookmarks:toggle-page'),
  bookmarkRemove: (key) => ipcRenderer.send('bookmarks:remove', key),
  bookmarkEdit: (key, title, url) => ipcRenderer.invoke('bookmarks:edit', key, title, url),
  bookmarkFolderRemove: (folder) => ipcRenderer.send('bookmarks:remove-folder', folder),
  onBookmarks: (cb) => listen('bookmarks:changed', () => cb()),
  historyList: (profileId, query, limit) => ipcRenderer.invoke('history:list', profileId, query, limit),
  historyRemove: (profileId, url) => ipcRenderer.send('history:remove', profileId, url),
  historyClearMenu: (profileId) => ipcRenderer.send('history:clear-menu', profileId),
  onHistory: (cb) => listen('history:changed', () => cb()),
  toggleRecording: () => ipcRenderer.send('recording:toggle'),
  tabMenu: (tabId) => ipcRenderer.send('tab-menu', tabId),
  addSpace: (name) => ipcRenderer.send('space-add', name),
  renameSpace: (id, name) => ipcRenderer.send('space-rename', id, name),
  spaceMenu: (id) => ipcRenderer.send('space-menu', id),
  deleteSpace: (id) => ipcRenderer.send('space-delete', id),
  groupMenu: (id) => ipcRenderer.send('group-menu', id),
  toggleInspect: () => ipcRenderer.send('inspect-toggle'),
  sendInspect: (note) => ipcRenderer.send('inspect-send', note),
  find: (text) => ipcRenderer.send('find', text),
  findStep: (forward) => ipcRenderer.send('find-step', forward),
  closeFind: () => ipcRenderer.send('find-close'),
  suggest: (query) => ipcRenderer.invoke('suggestions:search', query),
  showSuggestions: (rows, selected, anchor) => ipcRenderer.send('suggestions:show', rows, selected, anchor),
  hideSuggestions: () => ipcRenderer.send('suggestions:hide'),
  onSuggestion: (cb) => listen<SuggestionEvent>('suggestions:event', cb),
  resetZoom: () => ipcRenderer.send('zoom-reset'),
  onNotice(cb) {
    const remove = listen<string>('notice', cb)
    ipcRenderer.off('notice', keepEarly)
    if (early !== undefined) cb(early)
    early = undefined
    return remove
  }
}

contextBridge.exposeInMainWorld('snowy', api)
contextBridge.exposeInMainWorld('snowyDevices', devicesApi)
