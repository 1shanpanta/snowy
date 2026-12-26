import { randomUUID } from 'node:crypto'
import type { ClosedTab, Group, Profile, Tab, TabState } from '../shared/types'
import { canLoadAgain, hashRoute, sameUrl, withoutLogin } from '../shared/url'
import type { SavedState, SavedTab } from './persist'
import { mainGroups } from './spaces'

export const CLOSED_LIMIT = 5

type Closed = ClosedTab & { agent: boolean; pinned: boolean }

/** The tab to show when the one in front goes, the user's before an agent's. Never a pinned one, so no pin wakes unasked. */
const fallback = (tabs: Tab[]): Tab | undefined =>
  tabs.findLast((tab) => !tab.pinned && tab.owner === null) ?? tabs.findLast((tab) => !tab.pinned)

const MAX_NAME = 40

/** A space name: trimmed, one line, at most 40 characters. Empty text gives null. */
const cleanName = (name: string): string | null => name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) || null

type TabPatch = Partial<Pick<Tab, 'url' | 'title' | 'favicon' | 'sleeping' | 'loading' | 'audible' | 'muted' | 'source'>>

/** Pure tab model: no Electron imports, so it can be tested alone. */
export class TabStore {
  private tabs: Tab[] = []
  private activeTabId: string | null = null
  /** The space of the tab whose close left no tab on screen. */
  private lastProfileId: string | null = null
  private closed = new Map<string, Closed[]>()
  /** The full address of a tab that was opened with a name and password. Only its load gets it. */
  private logins = new Map<string, string>()
  /** For each tab left behind, the ids of its opener and of the openers before that one. */
  private openers = new WeakMap<Tab, string[]>()

  private profiles: Profile[]
  private groups: Group[]
  /** Ids of deleted spaces. An agent grant or saved data may still name one, so none is used again. */
  private retired: Set<string>

  constructor(profiles: Profile[], retired: string[] = []) {
    this.profiles = profiles.map((p) => ({ ...p }))
    this.groups = mainGroups(this.profiles)
    this.retired = new Set(retired)
  }

  retiredIds(): string[] {
    return [...this.retired]
  }

  /** Adds a space with a Main group. The id comes from the name, and is made unique. Returns null for an empty name. */
  addProfile(name: string): Profile | null {
    const clean = cleanName(name)
    if (!clean) return null
    const base = clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'space'
    let id = base
    for (let n = 2; this.retired.has(id) || this.profiles.some((p) => p.id === id); n++) id = `${base}-${n}`
    const profile: Profile = { id, name: clean }
    this.profiles.push(profile)
    this.groups.push(...mainGroups([profile]))
    return profile
  }

  renameProfile(id: string, name: string): boolean {
    const clean = cleanName(name)
    const profile = this.profiles.find((p) => p.id === id)
    if (!clean || !profile) return false
    profile.name = clean
    return true
  }

  /** Removes a space and its tabs. The last space cannot go. Returns the ids of the tabs it held, or null. */
  removeProfile(id: string): string[] | null {
    if (this.profiles.length < 2 || !this.profiles.some((p) => p.id === id)) return null
    const gone = this.tabs.filter((tab) => tab.profileId === id).map((tab) => tab.id)
    this.tabs = this.tabs.filter((tab) => tab.profileId !== id)
    for (const tabId of gone) this.logins.delete(tabId)
    this.profiles = this.profiles.filter((p) => p.id !== id)
    this.groups = this.groups.filter((g) => g.profileId !== id)
    this.closed.delete(id)
    this.retired.add(id)
    if (this.activeTabId && gone.includes(this.activeTabId)) this.activeTabId = fallback(this.tabs)?.id ?? null
    return gone
  }

  get activeId(): string | null {
    return this.activeTabId
  }

  get(id: string): Tab | undefined {
    return this.tabs.find((tab) => tab.id === id)
  }

  /** The profile of the active tab, else the last one used, else the first. */
  activeProfileId(): string {
    const active = this.activeTabId ? this.get(this.activeTabId) : undefined
    const last = this.profiles.find((p) => p.id === this.lastProfileId)
    return active?.profileId ?? last?.id ?? this.profiles[0]?.id ?? ''
  }

  /** An agent opens with `activate: false` so it never takes focus from the user. A new tab with an `opener` goes next to it. */
  open(
    url: string,
    profileId: string,
    groupId: string,
    reuse: boolean,
    opts: { activate?: boolean; owner?: string; opener?: string } = {}
  ): Tab | null {
    const activate = opts.activate ?? true
    if (reuse) {
      // Only a tab of the user: a page the user asks for never lands in the tab of an agent.
      const hit = this.tabs.find(
        (tab) =>
          tab.profileId === profileId &&
          tab.owner === null &&
          sameUrl(tab.url, url) &&
          hashRoute(tab.url) === hashRoute(url)
      )
      if (hit) {
        if (activate) this.activeTabId = hit.id
        return hit
      }
    }
    const tab = this.create(url, profileId, groupId, '', opts.owner ?? null)
    if (tab && activate) this.activeTabId = tab.id
    // A pinned opener stands in no group, so its link goes last.
    if (tab && opts.opener && !this.get(opts.opener)?.pinned) this.placeAfter(tab, opts.opener)
    return tab
  }

  /** Moves the newest tab behind its opener, and behind all that came from the opener before, so they keep their order. */
  private placeAfter(tab: Tab, opener: string): void {
    const from = this.tabs.findIndex((other) => other.id === opener)
    this.openers.set(tab, [opener, ...(this.openers.get(this.tabs[from]!) ?? [])])
    this.tabs.pop()
    let at = from + 1
    while (at < this.tabs.length && this.openers.get(this.tabs[at]!)?.includes(opener)) at++
    this.tabs.splice(at, 0, tab)
  }

  /** Finds a group by name inside a profile, or adds it. */
  ensureGroup(profileId: string, name: string): Group | null {
    if (!this.profiles.some((profile) => profile.id === profileId)) return null
    const found = this.groups.find((g) => g.profileId === profileId && g.name === name)
    if (found) return found
    const group: Group = { id: randomUUID(), profileId, name }
    this.groups.push(group)
    return group
  }

  activate(id: string): boolean {
    if (!this.get(id)) return false
    this.activeTabId = id
    return true
  }

  /** `keep` false leaves the tab out of the reopen list. */
  close(id: string, keep = true): Tab | null {
    const tab = this.get(id)
    if (!tab) return null
    // A pinned tab of the group stands elsewhere, so it is no neighbor.
    const siblings = this.tabs.filter((other) => other.groupId === tab.groupId && (other === tab || !other.pinned))
    const at = siblings.indexOf(tab)
    this.tabs = this.tabs.filter((other) => other.id !== id)
    this.logins.delete(id)
    if (keep) this.remember(tab)
    if (this.activeTabId === id) {
      const next =
        siblings[at + 1] ?? siblings[at - 1] ?? fallback(this.tabs.filter((o) => o.profileId === tab.profileId))
      this.activeTabId = next?.id ?? null
      if (!next) this.lastProfileId = tab.profileId
    }
    return tab
  }

  /**
   * Closes the tabs of a group, but no pinned one. A group other than Main goes too, and its pinned
   * tabs move to Main. Returns the ids of the closed tabs, or null.
   */
  closeGroup(id: string): string[] | null {
    const group = this.groups.find((g) => g.id === id)
    if (!group) return null
    const gone = this.tabs.filter((tab) => tab.groupId === id && !tab.pinned).map((tab) => tab.id)
    for (const tabId of gone) this.close(tabId)
    const main = `${group.profileId}-main`
    if (id !== main) {
      this.groups = this.groups.filter((g) => g.id !== id)
      for (const tab of this.tabs) if (tab.groupId === id) tab.groupId = main
    }
    return gone
  }

  /**
   * Pins a tab of the user at the end of the row of its space, or unpins it to the top of its group.
   * An agent's tab cannot be pinned.
   */
  pin(id: string, pinned: boolean): boolean {
    const tab = this.get(id)
    if (!tab || tab.owner !== null || tab.pinned === pinned) return false
    tab.pinned = pinned
    const rest = this.tabs.filter((other) => other !== tab)
    this.tabs = pinned ? [...rest, tab] : [tab, ...rest]
    return true
  }

  /** Restores the newest `count` closed tabs of a profile, oldest first. */
  reopen(profileId: string, count: number): Tab[] {
    const stack = this.closed.get(profileId) ?? []
    const taken = stack.splice(0, count).reverse()
    const created = taken.flatMap((entry) => {
      const tab = this.create(entry.url, profileId, entry.groupId, entry.title)
      if (tab) tab.pinned = entry.pinned
      return tab ? [tab] : []
    })
    const last = created.at(-1)
    if (last) this.activeTabId = last.id
    // Only the last one loads now.
    for (const tab of created.slice(0, -1)) tab.sleeping = true
    return created
  }

  /** Puts a tab before another one of its group (a pinned tab: of its row), or last when `beforeId` is null. */
  move(id: string, beforeId: string | null): boolean {
    const tab = this.get(id)
    const before = beforeId === null ? undefined : this.get(beforeId)
    const sameList = (other: Tab, moved: Tab) =>
      other.pinned === moved.pinned && (moved.pinned ? other.profileId === moved.profileId : other.groupId === moved.groupId)
    if (!tab || tab === before || (beforeId !== null && !(before && sameList(before, tab)))) return false
    const rest = this.tabs.filter((other) => other !== tab)
    rest.splice(before ? rest.indexOf(before) : rest.length, 0, tab)
    this.tabs = rest
    return true
  }

  update(id: string, patch: TabPatch): boolean {
    const tab = this.get(id)
    if (!tab) return false
    Object.assign(tab, patch, patch.url === undefined ? {} : { url: withoutLogin(patch.url) })
    return true
  }

  /** What a tab with no page yet loads: its address, with the name and password it was opened with. */
  loadAddress({ id, url }: Tab): string {
    const full = this.logins.get(id)
    return full && withoutLogin(full) === url ? full : url
  }

  /** What to write to disk: the user's tabs only, and the extra groups they sit in. */
  saveState(): SavedState {
    const tabs: SavedTab[] = this.tabs
      .filter((tab) => tab.owner === null && canLoadAgain(tab.url))
      // Pins first: a file over its limit of tabs loses the last ones.
      .sort((a, b) => Number(b.pinned) - Number(a.pinned))
      .map(({ id, profileId, groupId, url, title, favicon, pinned }) => ({
        id, profileId, groupId, url, title, favicon, ...(pinned && { pinned })
      }))
    const used = new Set(tabs.map((tab) => tab.groupId))
    const groups = this.groups.filter((g) => g.id !== `${g.profileId}-main` && used.has(g.id))
    const active = tabs.some((tab) => tab.id === this.activeTabId) ? this.activeTabId : null
    return { groups, tabs, activeTabId: active }
  }

  /**
   * Loads saved tabs into a fresh store. They start asleep. A tab of a space that is gone is dropped,
   * and a tab of a missing group goes to the first group of its space.
   */
  restore(saved: SavedState): void {
    const known = (profileId: string) => this.profiles.some((p) => p.id === profileId)
    for (const group of saved.groups) {
      if (known(group.profileId) && !this.groups.some((g) => g.id === group.id)) this.groups.push({ ...group })
    }
    for (const tab of saved.tabs) {
      const group =
        this.groups.find((g) => g.id === tab.groupId && g.profileId === tab.profileId) ??
        this.groups.find((g) => g.profileId === tab.profileId)
      if (!group || this.get(tab.id)) continue
      const url = withoutLogin(tab.url)
      this.tabs.push({
        ...tab, url, groupId: group.id, sleeping: true, loading: false, pinned: tab.pinned === true,
        owner: null, audible: false, muted: false, source: null
      })
    }
    const active = saved.activeTabId ? this.get(saved.activeTabId) : undefined
    this.activeTabId = active?.id ?? this.tabs.at(-1)?.id ?? null
  }

  snapshot(): TabState {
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

  private create(
    url: string,
    profileId: string,
    groupId: string,
    title: string,
    owner: string | null = null
  ): Tab | null {
    const group =
      this.groups.find((g) => g.id === groupId && g.profileId === profileId) ??
      this.groups.find((g) => g.profileId === profileId)
    if (!group) return null
    const tab: Tab = {
      id: randomUUID(),
      profileId,
      groupId: group.id,
      url: withoutLogin(url),
      title,
      favicon: null,
      sleeping: false,
      loading: false,
      pinned: false,
      owner,
      audible: false,
      muted: owner !== null,
      source: null
    }
    if (tab.url !== url) this.logins.set(tab.id, url)
    this.tabs.push(tab)
    return tab
  }

  private remember(tab: Tab): void {
    if (!canLoadAgain(tab.url)) return
    const stack = this.closed.get(tab.profileId) ?? []
    stack.unshift({ url: tab.url, title: tab.title, groupId: tab.groupId, agent: tab.owner !== null, pinned: tab.pinned })
    if (stack.length > CLOSED_LIMIT) {
      // A tab of an agent goes first, so agents never push out what the user closed.
      const oldestAgent = stack.findLastIndex((entry) => entry.agent)
      stack.splice(oldestAgent === -1 ? stack.length - 1 : oldestAgent, 1)
    }
    this.closed.set(tab.profileId, stack)
  }
}
