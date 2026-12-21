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
  /** Name of the agent that opened the tab, or null for a tab the user opened. */
  owner: string | null
}

export type ClosedTab = { url: string; title: string; groupId: string }

export type TabState = {
  profiles: Profile[]
  groups: Group[]
  tabs: Tab[]
  activeTabId: string | null
  closedCount: Record<string, number>
}

export type FileEntry = { name: string; path: string; dir: boolean }

/** A question an agent asked. The text and options are the agent's own words. */
export type Question = { id: string; client: string; text: string; options: string[]; askedAt: number }

/** The user's answer: one of the options, free text, or none when it timed out or the agent left. */
export type Reply = { kind: 'choice' | 'typed' | 'none'; text: string }

/** One agent that has access. `step` is what it is doing now, or null when idle. */
export type AgentInfo = {
  client: string
  profiles: string[]
  connected: boolean
  step: string | null
  tabs: number
  lastAt: number
  stopped: boolean
}

/** The tabs, plus what Home shows: agents, their questions, and whether Home is open. */
export type AppState = TabState & {
  agentsStopped: boolean
  home: boolean
  agents: AgentInfo[]
  questions: Question[]
}

export type SnowyApi = {
  getState(): Promise<AppState>
  onState(cb: (state: AppState) => void): () => void
  open(input: string, profileId: string, groupId: string, reuse: boolean): void
  activate(tabId: string): void
  close(tabId: string): void
  reopen(profileId: string, count: number): void
  navigate(tabId: string, input: string): void
  back(tabId: string): void
  forward(tabId: string): void
  reload(tabId: string): void
  /** Lets agents connect again after the user stopped them. */
  resumeAgents(): void
  setHome(open: boolean): void
  answerQuestion(id: string, reply: Reply): void
  /** Stops one agent now, or lets it connect again. */
  stopAgent(client: string, stop: boolean): void
  filesRoots(): Promise<string[]>
  filesAddRoot(): Promise<string[]>
  filesRemoveRoot(root: string): Promise<string[]>
  filesList(dir: string): Promise<FileEntry[]>
  filesSearch(root: string, query: string): Promise<FileEntry[]>
  openFile(path: string): void
  reveal(path: string): void
  /** Opens the right-click menu of a files panel row. `compareFirst` is the video picked earlier for a compare, if any. */
  filesMenu(path: string, compareFirst: string | null): void
  /** Tells the panel which video starts a compare, or null when the compare ended. */
  onFilesCompare(cb: (first: string | null) => void): () => void
  /** Starts a native drag of a file, so a page can take it. Call it from the row's dragstart. */
  filesDrag(path: string): void
  /** Opens the tab's right-click menu: share it with an agent, or take it back. */
  tabMenu(tabId: string): void
  /** Makes a space and opens a tab in it. */
  addSpace(name: string): void
  renameSpace(id: string, name: string): void
  /** Opens the space's right-click menu, which deletes it after a confirmation. */
  spaceMenu(id: string): void
}

/** What a card shows. `from` and `folder` are the program's own words, not checked by snowy. */
export type PromptData =
  | { kind: 'connect'; client: string; profiles: string[]; hours: number; from: string; folder: string }
  | { kind: 'write'; client: string; what: string; sites: string[]; minutes: number; guard: string | null }
  | { kind: 'attach'; client: string; name: string; size: number }

export type PromptApi = { answer(allow: boolean): void }

/** What the overlay draws. `x` and `y` are screen pixels from the top left of the page area. */
export type AgentEvent =
  | { kind: 'move'; x: number; y: number; who: string }
  | { kind: 'click' }
  | { kind: 'type' }
  | { kind: 'busy'; on: boolean }

export type OverlayApi = { onEvent(cb: (event: AgentEvent) => void): void }
