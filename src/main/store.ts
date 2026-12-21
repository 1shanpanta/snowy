import { randomUUID } from 'node:crypto'
import type { AppState, ClosedTab, Group, Profile, Tab } from '../shared/types'
import { sameUrl } from '../shared/url'

export const CLOSED_LIMIT = 5

type TabPatch = Partial<Pick<Tab, 'url' | 'title' | 'favicon' | 'sleeping'>>

/** Pure tab model: no Electron imports, so it can be tested alone. */
export class TabStore {
  private tabs: Tab[] = []
  private activeTabId: string | null = null
  private closed = new Map<string, ClosedTab[]>()

  constructor(
    private profiles: Profile[],
    private groups: Group[]
  ) {}

  get activeId(): string | null {
    return this.activeTabId
  }

  get(id: string): Tab | undefined {
    return this.tabs.find((tab) => tab.id === id)
  }

  /** The profile of the active tab, else the first profile. */
  activeProfileId(): string {
    const active = this.activeTabId ? this.get(this.activeTabId) : undefined
    return active?.profileId ?? this.profiles[0]?.id ?? ''
  }

  open(url: string, profileId: string, groupId: string, reuse: boolean): Tab | null {
    if (reuse) {
      const hit = this.tabs.find((tab) => tab.profileId === profileId && sameUrl(tab.url, url))
      if (hit) {
        this.activeTabId = hit.id
        return hit
      }
    }
    const tab = this.create(url, profileId, groupId, '')
    if (tab) this.activeTabId = tab.id
    return tab
  }

  activate(id: string): boolean {
    if (!this.get(id)) return false
    this.activeTabId = id
    return true
  }

  close(id: string): Tab | null {
    const tab = this.get(id)
    if (!tab) return null
    const siblings = this.tabs.filter((other) => other.groupId === tab.groupId)
    const at = siblings.indexOf(tab)
    this.tabs = this.tabs.filter((other) => other.id !== id)
    this.remember(tab)
    if (this.activeTabId === id) {
      const next =
        siblings[at + 1] ?? siblings[at - 1] ?? this.tabs.filter((o) => o.profileId === tab.profileId).at(-1)
      this.activeTabId = next?.id ?? null
    }
    return tab
  }

  /** Restores the newest `count` closed tabs of a profile, oldest first. */
  reopen(profileId: string, count: number): Tab[] {
    const stack = this.closed.get(profileId) ?? []
    const taken = stack.splice(0, count).reverse()
    const created = taken.flatMap((entry) => {
      const tab = this.create(entry.url, profileId, entry.groupId, entry.title)
      return tab ? [tab] : []
    })
    const last = created.at(-1)
    if (last) this.activeTabId = last.id
    return created
  }

  update(id: string, patch: TabPatch): boolean {
    const tab = this.get(id)
    if (!tab) return false
    Object.assign(tab, patch)
    return true
  }

  snapshot(): AppState {
    return {
      profiles: this.profiles,
      groups: this.groups,
      tabs: this.tabs.map((tab) => ({ ...tab })),
      activeTabId: this.activeTabId,
      closedCount: Object.fromEntries(
        this.profiles.map((profile) => [profile.id, this.closed.get(profile.id)?.length ?? 0])
      )
    }
  }

  private create(url: string, profileId: string, groupId: string, title: string): Tab | null {
    const group =
      this.groups.find((g) => g.id === groupId && g.profileId === profileId) ??
      this.groups.find((g) => g.profileId === profileId)
    if (!group) return null
    const tab: Tab = {
      id: randomUUID(),
      profileId,
      groupId: group.id,
      url,
      title,
      favicon: null,
      sleeping: false
    }
    this.tabs.push(tab)
    return tab
  }

  private remember(tab: Tab): void {
    const stack = this.closed.get(tab.profileId) ?? []
    stack.unshift({ url: tab.url, title: tab.title, groupId: tab.groupId })
    stack.length = Math.min(stack.length, CLOSED_LIMIT)
    this.closed.set(tab.profileId, stack)
  }
}
