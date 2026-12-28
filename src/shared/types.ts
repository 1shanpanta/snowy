import type { ActivityEntry } from './activity'
import type { Bookmark } from './bookmarks'
import type { Connection } from './connection'
import type { DownloadAction, DownloadEntry } from './downloads'
import type { HistoryPage } from './history'
import type { LinkParts } from './link-status'
import type { Look, Palette } from './look'
import type { Mention } from './mentions'
import type { PaletteMatches } from './palette'
import type { RecipeRun } from './recipes'
import type { Recording } from './recording'
import type { SuggestionAnchor, SuggestionEvent, SuggestionRow } from './suggestions'
import type { UpdateInfo } from './update'

export type Profile = { id: string; name: string }
export type Group = { id: string; profileId: string; name: string }

export type Tab = {
  id: string
  profileId: string
  groupId: string
  url: string
  title: string
  favicon: string | null
  sleeping: boolean
  /** The page of the tab loads now. Never saved. */
  loading: boolean
  /** The tab stands in the icon row of its space. Never true for an agent's tab. */
  pinned: boolean
  /** Name of the agent that opened the tab, or null for a tab the user opened. */
  owner: string | null
  /** The page makes sound now. Set by main from the page's audio state. */
  audible: boolean
  /** The page's sound is off. A tab an agent opened starts muted. */
  muted: boolean
  /** For a localhost tab: the repo and branch of the program that serves it, when main could find them. */
  source: LocalSource | null
}

/** Where a local server runs from. `branch` is null on a detached HEAD or a repo with no commit. */
export type LocalSource = { repo: string; branch: string | null }

export type ClosedTab = { url: string; title: string; groupId: string }

export type TabState = {
  profiles: Profile[]
  groups: Group[]
  tabs: Tab[]
  activeTabId: string | null
  closedCount: Record<string, number>
}

export type FileEntry = { name: string; path: string; dir: boolean }

/** A question an agent asked, in the agent's own words. With a `tabId` it asks the user to do a step in that tab. */
export type Question = { id: string; client: string; text: string; options: string[]; askedAt: number; tabId?: string }

/** The user's answer: one of the options, free text, or none when it timed out or the agent left. */
export type Reply = { kind: 'choice' | 'typed' | 'none'; text: string }

/** One agent that has access. `step` is what it is doing now, or null when idle. */
export type AgentInfo = {
  client: string
  profiles: string[]
  connected: boolean
  /** Session ids that are connected now. */
  sessions: number
  step: string | null
  /** True while any call runs that does not only wait for the user. */
  working: boolean
  tabs: number
  lastAt: number
  stopped: boolean
  /** Set while the agent waits for the user to sign in. Home shows a Continue button. */
  waiting: 'signin' | null
  /** Items the user sent that this agent has not read yet. */
  inbox: number
}

/**
 * A download that ended. `by` is the agent that made it, or null for the user's own tab.
 * A finished tab recording uses the same toast, with `recording` set.
 */
export type DownloadToast = {
  id: number
  name: string
  path: string
  ok: boolean
  by: string | null
  recording?: boolean
  /** Save Page As ended. */
  page?: boolean
}

/** Inspect mode: picking an element, then the user's note about the one picked. */
export type InspectState = { phase: 'off' } | { phase: 'picking' } | { phase: 'note'; target: string }

/**
 * Why a tab shows no page. `id` differs for each failure, so a second one of the same kind counts as new.
 * A `hung` page is there but does not answer, and the user can wait for it.
 */
export type Problem = { id: number; code: string; url: string; crashed: boolean; hung?: boolean }

/** Find in page: match `at` of `of`. `of` is null before a search. `opened` goes up on each Cmd+F. */
export type FindState = { at: number; of: number | null; opened: number }

/** The tabs, plus what Home shows: agents, their questions, and whether Home is open. */
export type AppState = TabState & {
  agentsStopped: boolean
  /** A newer release than this app, or null. The sidebar shows a button for it. */
  update: UpdateInfo | null
  home: boolean
  /** The space of the tab in front, or the last one used when no tab is open. */
  activeProfileId: string
  inspect: InspectState
  /** Null while the find bar is closed. */
  find: FindState | null
  /** Whether the page on screen is bookmarked. Null when there is no page to bookmark. */
  bookmarked: boolean | null
  /** The zoom of the page on screen, in percent. 100 when no page is on screen. */
  zoom: number
  /** Why the tab in front shows no page, or null. */
  problem: Problem | null
  /** For the page on screen. Null with no page, on a blank one, and while it moves to another site. */
  connection: Connection | null
  /** Goes up on each Cmd+L, which puts the keyboard in the address field. */
  addressFocus: number
  /** Goes up on each Cmd+Y, which shows the History view. */
  historyAsked: number
  /** The Devices panel is open. It fills the page area, like Home. */
  devices: boolean
  /** False when the user hid the sidebar. The page area then takes the whole window width. */
  sidebar: boolean
  /** The wallpaper and the colors of the window. */
  look: Look
  agents: AgentInfo[]
  questions: Question[]
  toast: DownloadToast | null
  /** What agents mentioned, newest first. Only mentions whose space still exists. */
  mentions: Mention[]
  /** Where each agent is in each recipe it reported. */
  recipeRuns: RecipeRun[]
  /** How many agent actions were ever logged, so it changes on each one. */
  activity: number
  /** The tab recording that runs now, or null. */
  recording: Recording | null
  /** Who works in the tab on screen. Null when no tab is on screen, or no agent can use it. */
  control: 'agent' | 'user' | null
  /** Whether the active tab has a page to go back or forward to. */
  history: { back: boolean; forward: boolean }
}

/** `path` means installed, but the terminal does not look in that folder until the user runs `line`. */
export type CommandState = { kind: 'missing' } | { kind: 'ready' } | { kind: 'path'; line: string } | { kind: 'failed'; message: string }

export type SnowyApi = {
  getState(): Promise<AppState>
  onState(cb: (state: AppState) => void): () => void
  /** With `behind`, the user stays on the page and gets a new tab, whatever `reuse` says. */
  open(input: string, profileId: string, groupId: string, reuse: boolean, behind?: boolean): void
  activate(tabId: string): void
  close(tabId: string): void
  reopen(profileId: string, count: number): void
  navigate(tabId: string, input: string): void
  back(tabId: string): void
  forward(tabId: string): void
  reload(tabId: string): void
  /** Stops the load of the tab's page. */
  stop(tabId: string): void
  /** Opens the menu of the history entries on one side of the tab's page. */
  historyMenu(tabId: string, back: boolean): void
  /** Opens the menu of the site on screen, at this point of the window UI. */
  siteMenu(x: number, y: number): void
  /** Gives a page that does not answer more time. */
  waitForPage(tabId: string): void
  /** Puts a tab before another one of its group (a pinned tab: of its row), or last when `beforeId` is null. */
  moveTab(tabId: string, beforeId: string | null): void
  setTabMuted(tabId: string, muted: boolean): void
  /** Lets agents connect again after the user stopped them. */
  resumeAgents(): void
  setHome(open: boolean): void
  setDevices(open: boolean): void
  setSidebar(shown: boolean): void
  setLook(look: Pick<Look, 'wallpaper' | 'colors'>): void
  /** Asks for a picture, and uses it as the wallpaper. */
  pickWallpaper(): void
  /** The bytes of the user's own picture, or null when there is none. */
  ownWallpaper(): Promise<Uint8Array<ArrayBuffer> | null>
  /** Gives the keyboard to the page of the tab in front. */
  focusPage(): void
  answerQuestion(id: string, reply: Reply): void
  /** Brings the tab of a help request to the front, and takes it over. */
  openHelp(questionId: string): void
  /** Takes over the tab on screen, or hands it back. */
  toggleTakeover(): void
  /**
   * Puts the text of an open question on the clipboard, or one code block or table of it, named by its
   * place in `parseBlocks`. Gives false when the question or the block is gone.
   */
  copyQuestion(id: string, block?: number): Promise<boolean>
  /** Opens the page of the newer release in the default browser. */
  openUpdate(): void
  /** Whether the user's terminal finds the snowy command of this app. */
  commandState(): Promise<CommandState>
  /** Installs the snowy command in ~/.local/bin and tells how it went. */
  installCommand(): Promise<CommandState>
  /** Copies the command of the `path` state. */
  copyPathCommand(): Promise<boolean>
  /** Copies the connect or MCP command of an agent kind. False when the kind or step is unknown. */
  copyAgentCommand(kind: string, step: 'connect' | 'mcp'): Promise<boolean>
  /** Opens a mention and its links as tabs in its space. It shows the first, unless they stay `behind`. */
  openMention(id: string, behind?: boolean): void
  /** The newest 50 agent actions, newest first. */
  activity(): Promise<ActivityEntry[]>
  /** Asks where to save the whole activity log as JSON. */
  saveActivity(): void
  /** Stops one agent now, or lets it connect again. */
  stopAgent(client: string, stop: boolean): void
  /** Tells an agent that waits for a sign-in to go on, for a page that only looked like a login. */
  continueAgent(client: string): void
  /** Ends an agent's access: removes its grant and key file and closes its connections. */
  revokeAgent(client: string): void
  /** Lets an agent use a space made after it was allowed. The grant keeps its expiry. */
  addAgentSpace(client: string, profileId: string): void
  filesRoots(): Promise<string[]>
  filesAddRoot(): Promise<string[]>
  filesRemoveRoot(root: string): Promise<string[]>
  filesList(dir: string): Promise<FileEntry[]>
  filesSearch(root: string, query: string): Promise<FileEntry[]>
  openFile(path: string): void
  reveal(path: string): void
  dismissToast(id: number): void
  /** The downloads of this run, newest first. */
  downloads(): Promise<DownloadEntry[]>
  /** Runs when the list of downloads changed. */
  onDownloads(cb: (list: DownloadEntry[]) => void): () => void
  /** Runs when the menu or its shortcut asks for the list. */
  onShowDownloads(cb: () => void): () => void
  download(id: number, action: DownloadAction): void
  /** Takes every download that is not running or paused out of the list. */
  clearDownloads(): void
  /** Opens the right-click menu of a files panel row. `compareFirst` is the video picked earlier for a compare, if any. */
  filesMenu(path: string, compareFirst: string | null): void
  /** Tells the panel which video starts a compare, or null when the compare ended. */
  onFilesCompare(cb: (first: string | null) => void): () => void
  bookmarksList(): Promise<Bookmark[]>
  /** Opens the import menu: each Chromium browser profile found, and an HTML file. */
  bookmarksImportMenu(): void
  /** Bookmarks the page on screen, or removes its bookmarks. */
  toggleBookmark(): void
  /** `key` comes from `keyOf`. */
  bookmarkRemove(key: string): void
  /** False when the address is not a web page, or the folder already has it. A notice gives the reason. */
  bookmarkEdit(key: string, title: string, url: string): Promise<boolean>
  /** Removes a folder and everything in it, after a question. */
  bookmarkFolderRemove(folder: string[]): void
  /** Runs when the saved bookmarks changed. */
  onBookmarks(cb: () => void): () => void
  /** The newest `limit` visited pages of one space that match the query. */
  historyList(profileId: string, query: string, limit: number): Promise<HistoryPage>
  historyRemove(profileId: string, url: string): void
  /** Opens the menu that clears a part of the history of one space, or all of it. */
  historyClearMenu(profileId: string): void
  /** Runs when the history changed. */
  onHistory(cb: () => void): () => void
  /** Starts a native drag of a file, so a page can take it. Call it from the row's dragstart. */
  filesDrag(path: string): void
  /** Starts recording the active tab, or stops the recording that runs. */
  toggleRecording(): void
  /** Opens the tab's right-click menu: share it with an agent, or take it back. */
  tabMenu(tabId: string): void
  /** Makes a space and opens a tab in it. */
  addSpace(name: string): void
  renameSpace(id: string, name: string): void
  /** Opens the space's right-click menu, which deletes it after a confirmation. */
  spaceMenu(id: string): void
  /** Asks to delete the space. A confirmation box comes first, and the last space cannot be deleted. */
  deleteSpace(id: string): void
  /** Opens the group's right-click menu, which closes its tabs. */
  groupMenu(id: string): void
  /** Starts or ends inspect mode on the active tab. */
  toggleInspect(): void
  /** Sends the picked element with the user's note to an agent. */
  sendInspect(note: string): void
  /** Searches the page in front for new text. */
  find(text: string): void
  findStep(forward: boolean): void
  closeFind(): void
  /** The bookmarks and visited pages of the space in front that match the text of the address field. */
  suggest(query: string): Promise<PaletteMatches>
  /** Draws the list under the address field, or draws it again. */
  showSuggestions(rows: SuggestionRow[], selected: number, anchor: SuggestionAnchor): void
  hideSuggestions(): void
  onSuggestion(cb: (event: SuggestionEvent) => void): () => void
  /** Sets the page on screen to its actual size. */
  resetZoom(): void
  /** Short confirmations from main, such as "Sent to claude-code". */
  onNotice(cb: (text: string) => void): () => void
}

/** What a card shows. `from` and `folder` are the program's own words, not checked by snowy. */
export type PromptData =
  | { kind: 'connect'; client: string; profiles: string[]; hours: number; from: string; folder: string }
  | { kind: 'write'; client: string; what: string; sites: string[]; minutes: number; guard: string | null; device: string | null; from: string[] | null; sensitive: string | null }
  | { kind: 'secret'; client: string; site: string; field: string; label: string }
  | { kind: 'attach'; client: string; name: string; size: number }
  | { kind: 'sign-in'; host: string; proxy: boolean; insecure: boolean; wrong: boolean }

export type PromptApi = {
  answer(allow: boolean): void
  /** Sends the secret the user typed. It goes to the page and never to the agent. */
  submitSecret(value: string): void
  /** Sends the name and password of an HTTP sign-in. Chromium gets them and no agent does. */
  signIn(name: string, password: string): void
}

/** What the overlay draws. `x` and `y` are screen pixels from the top left of the page area. */
export type AgentEvent =
  | { kind: 'move'; x: number; y: number; who: string }
  | { kind: 'click' }
  | { kind: 'type' }
  | { kind: 'busy'; on: boolean }

export type OverlayApi = { onEvent(cb: (event: AgentEvent) => void): void }

/**
 * What the box for the link under the mouse draws. `right` is true when it moved out of the pointer's way.
 * `notice` is for the line at the top of a page in full screen.
 */
export type LinkStatusData = LinkParts & { right: boolean; notice?: boolean; colors: Palette }

export type LinkStatusApi = { onStatus(cb: (data: LinkStatusData) => void): void }
