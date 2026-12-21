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

/** The tabs, plus whether the user has stopped every agent. */
export type AppState = TabState & { agentsStopped: boolean }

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
  filesRoots(): Promise<string[]>
  filesAddRoot(): Promise<string[]>
  filesRemoveRoot(root: string): Promise<string[]>
  filesList(dir: string): Promise<FileEntry[]>
  filesSearch(root: string, query: string): Promise<FileEntry[]>
  openFile(path: string): void
  reveal(path: string): void
}

/** What a card shows. `from` and `folder` are the program's own words, not checked by snowy. */
export type PromptData =
  | { kind: 'connect'; client: string; profiles: string[]; hours: number; from: string; folder: string }
  | { kind: 'write'; client: string; what: string; sites: string[]; minutes: number }

export type PromptApi = { answer(allow: boolean): void }

/** What the overlay draws. `x` and `y` are screen pixels from the top left of the page area. */
export type AgentEvent =
  | { kind: 'move'; x: number; y: number; who: string }
  | { kind: 'click' }
  | { kind: 'type' }
  | { kind: 'busy'; on: boolean }

export type OverlayApi = { onEvent(cb: (event: AgentEvent) => void): void }
