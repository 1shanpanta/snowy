import type { ContextMenuParams, MenuItemConstructorOptions, WebContents } from 'electron'
import { canLoadAgain, searchUrl } from '../shared/url'
import { plain } from './plain'

const SHOWN = 30
/** macOS can give more than 10. */
const MAX_SUGGESTIONS = 5

type Item = { label: string; enabled?: boolean; click: () => void }

/** A menu reads one & as a shortcut mark and drops it. */
function shorten(text: string): string {
  const letters = Array.from(plain(text).replace(/\s+/g, ' '))
  return (letters.length > SHOWN ? `${letters.slice(0, SHOWN).join('').trim()}...` : letters.join('')).replace(/&/g, '&&')
}

export type PageMenuActions = {
  /** The items that save the image or video under the pointer. */
  save: Item[]
  openTab(url: string): void
  copyText(text: string): void
  step(by: 1 | -1): void
  reload(): void
}

/** The right-click menu of a page. */
export function pageMenu(
  wc: WebContents,
  params: ContextMenuParams,
  { save, openTab, copyText, step, reload }: PageMenuActions
): MenuItemConstructorOptions[] {
  const { linkURL, mediaType, isEditable, editFlags, misspelledWord, dictionarySuggestions, x, y } = params
  const selected = params.selectionText.trim()
  const copy = { label: 'Copy', enabled: editFlags.canCopy, click: () => wc.copy() }
  const history = wc.navigationHistory

  const link = [
    ...(canLoadAgain(linkURL) ? [{ label: 'Open link in new tab', click: () => openTab(linkURL) }] : []),
    ...(linkURL ? [{ label: 'Copy link', click: () => copyText(linkURL) }] : [])
  ]
  const media = [...(mediaType === 'image' ? [{ label: 'Copy image', click: () => wc.copyImageAt(x, y) }] : []), ...save]
  const spelling =
    isEditable && misspelledWord
      ? dictionarySuggestions.slice(0, MAX_SUGGESTIONS).map((word) => ({ label: word, click: () => wc.replaceMisspelling(word) }))
      : []
  const text = isEditable
    ? [
        { label: 'Cut', enabled: editFlags.canCut, click: () => wc.cut() },
        copy,
        { label: 'Paste', enabled: editFlags.canPaste, click: () => wc.paste() }
      ]
    : selected
      ? [copy, { label: `Search for "${shorten(selected)}"`, click: () => openTab(searchUrl(selected)) }]
      : []

  const groups: Item[][] = [link, media, spelling, text].filter((group) => group.length > 0)
  if (groups.length === 0) {
    groups.push([
      { label: 'Back', enabled: history.canGoBack(), click: () => step(-1) },
      { label: 'Forward', enabled: history.canGoForward(), click: () => step(1) },
      { label: 'Reload', click: reload }
    ])
  }
  return groups.flatMap((group, at) => [
    ...(at > 0 ? [{ type: 'separator' as const }] : []),
    // An agent can close its tab while the menu is open.
    ...group.map((item) => ({ ...item, click: () => void (wc.isDestroyed() || item.click()) }))
  ])
}
