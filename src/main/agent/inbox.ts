import { clip } from '../../shared/clip'
import type { AgentInfo } from '../../shared/types'
import { withoutLogin } from '../../shared/url'

/** What the user sent to an agent: the active tab, or one element on a page. Never a picture. */
export type InboxItem = {
  kind: 'tab' | 'element'
  url: string
  title: string
  /** The text the user had selected, for a tab. */
  selection?: string
  /** A stable CSS path to the picked element. Absent when the element is inside an iframe or a shadow root. */
  selector?: string
  /** The role and name of the picked element, for example: button "Buy now". */
  target?: string
  /** The page viewport in CSS pixels when the element was picked. */
  viewport?: { width: number; height: number }
  /** The user's own words about the element. */
  note?: string
  sentAt: number
}

export const INBOX_LIMIT = 20
const LIMITS = { url: 2000, title: 200, selection: 4000, selector: 1000, target: 200, note: 500 }

const oneLine = (text: string, max: number) => clip(text.replace(/\p{Cc}/gu, ' ').trim(), max)
const size = (value: number) => Math.max(0, Math.min(10_000, Math.round(value)))

/** Cuts every field to its limit, so one item cannot flood an agent's context. */
export function cleanItem(item: Omit<InboxItem, 'sentAt'>, now: number): InboxItem {
  const clean: InboxItem = {
    kind: item.kind,
    url: oneLine(withoutLogin(item.url), LIMITS.url),
    title: oneLine(item.title, LIMITS.title),
    sentAt: now
  }
  const selection = item.selection && clip(item.selection.trim(), LIMITS.selection)
  if (selection) clean.selection = selection
  // A cut selector points at another element or at nothing, so a long one is left out.
  if (item.selector && item.selector.length <= LIMITS.selector) clean.selector = item.selector
  const target = item.target && oneLine(item.target, LIMITS.target)
  if (target) clean.target = target
  const note = item.note && oneLine(item.note, LIMITS.note)
  if (note) clean.note = note
  if (item.viewport) clean.viewport = { width: size(item.viewport.width), height: size(item.viewport.height) }
  return clean
}

/** Items the user sent, waiting for each agent to read them. An agent reads its own items once. */
export class Inbox {
  private items = new Map<string, InboxItem[]>()

  push(client: string, item: Omit<InboxItem, 'sentAt'>, now = Date.now()): void {
    const list = [...(this.items.get(client) ?? []), cleanItem(item, now)]
    this.items.set(client, list.slice(-INBOX_LIMIT))
  }

  /** Returns the client's items and clears them. */
  take(client: string): InboxItem[] {
    const list = this.items.get(client) ?? []
    this.items.delete(client)
    return list
  }

  count(client: string): number {
    return this.items.get(client)?.length ?? 0
  }

  drop(client: string): void {
    this.items.delete(client)
  }
}

/** The agents that may receive something from a tab of this profile: access to it, and not stopped. */
export function eligibleAgents(agents: AgentInfo[], profileId: string): string[] {
  return agents.filter((agent) => agent.profiles.includes(profileId) && !agent.stopped).map((agent) => agent.client)
}
