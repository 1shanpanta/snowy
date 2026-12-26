import type { MenuItemConstructorOptions } from 'electron'
import type { Tab } from '../shared/types'
import { canLoadAgain } from '../shared/url'

/** The tabs under this one in its group, in the order of the sidebar. All of its group are under a pinned one. */
export function tabsBelow(tabs: Tab[], { id, groupId }: Tab): Tab[] {
  const group = tabs.filter((tab) => tab.groupId === groupId && !tab.pinned)
  return group.slice(group.findIndex((tab) => tab.id === id) + 1)
}

export type TabActions = {
  newBelow(): void
  reload(): void
  duplicate(): void
  setMuted(muted: boolean): void
  copyAddress(): void
  close(): void
  closeMany(ids: string[]): void
  reopen(): void
}

/**
 * The right-click menu of a tab. "Others" and "Below" stay in its group, which belongs to one space or one agent.
 * They skip pinned tabs, and are off for a pinned one: its icon stands in no group.
 */
export function tabMenu(
  tab: Tab,
  tabs: Tab[],
  { canReopen, share }: { canReopen: boolean; share: MenuItemConstructorOptions[] },
  actions: TabActions
): MenuItemConstructorOptions[] {
  const others = tab.pinned ? [] : tabs.filter((other) => other.groupId === tab.groupId && !other.pinned && other.id !== tab.id)
  const below = tab.pinned ? [] : tabsBelow(tabs, tab)
  const closeMany = (label: string, gone: Tab[]): MenuItemConstructorOptions => ({
    label,
    enabled: gone.length > 0,
    click: () => actions.closeMany(gone.map(({ id }) => id))
  })
  // A new tab is the user's, and in the group of an agent it would pass for one of the agent's.
  const mine = tab.owner === null
  return [
    ...(mine ? [{ label: 'New Tab Below', click: actions.newBelow }] : []),
    { label: 'Reload', click: actions.reload },
    // A blank or blob: page cannot load a second time.
    ...(mine ? [{ label: 'Duplicate', enabled: canLoadAgain(tab.url), click: actions.duplicate }] : []),
    { label: tab.muted ? 'Unmute' : 'Mute', click: () => actions.setMuted(!tab.muted) },
    { label: 'Copy Address', click: actions.copyAddress },
    { type: 'separator' },
    { label: 'Close', click: actions.close },
    closeMany('Close Others', others),
    closeMany('Close Tabs Below', below),
    { label: 'Reopen Closed Tab', enabled: canReopen, click: actions.reopen },
    { type: 'separator' },
    ...share
  ]
}
