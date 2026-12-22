import type { OutlineEntry } from './outline'

/**
 * Turns the DOM node ids of a page into refs, and back. Chromium uses the same node ids again on the next
 * page, so each document of a tab counts on from the highest ref given out before it. An old ref is then
 * below the start of the current document, and never names an element of it.
 */
export class TabRefs {
  private tabs = new Map<string, { doc: string; start: number }>()

  /** `highest` is where the count begins. */
  constructor(private highest = 0) {}

  /** The entries with a ref in place of the node id. `doc` names the document they were read from. */
  give(tabId: string, doc: string, entries: OutlineEntry[]): OutlineEntry[] {
    const start = this.startOf(tabId, doc)
    return entries.map((entry) => {
      const ref = start + entry.ref
      this.highest = Math.max(this.highest, ref)
      return { ...entry, ref }
    })
  }

  /** The node id behind a ref, or null when the ref is from a document the tab showed before. */
  node(tabId: string, doc: string, ref: number): number | null {
    const id = ref - this.startOf(tabId, doc)
    return id > 0 ? id : null
  }

  private startOf(tabId: string, doc: string): number {
    const known = this.tabs.get(tabId)
    if (known?.doc === doc) return known.start
    this.tabs.set(tabId, { doc, start: this.highest })
    return this.highest
  }
}
