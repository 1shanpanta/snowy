import type { Palette } from './look'

/** One line of the list under an address field, as it is drawn. What it does stays in the window UI. */
export type SuggestionRow = { id: string; label: string; hint: string; icon: 'search' | 'go' | 'tab' | 'bookmark' | 'history' }

/** Where the list goes, in the CSS pixels of the window UI. */
export type SuggestionAnchor = { x: number; y: number; width: number }

/** What the list window tells the window UI. A line goes by its id, because the lines can move under the pointer. */
export type SuggestionEvent =
  | { type: 'hover'; id: string }
  | { type: 'pick'; id: string; newTab: boolean }
  | { type: 'closed' }

export type SuggestionData = { rows: SuggestionRow[]; selected: number; colors: Palette }

export type SuggestionsApi = {
  onData(cb: (data: SuggestionData) => void): void
  /** The list is on the page, at this height. The window shows only then, so it never shows the list before. */
  drawn(height: number): void
  hover(id: string): void
  pick(id: string, newTab: boolean): void
}
