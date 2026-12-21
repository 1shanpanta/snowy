import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  mergeBookmarks,
  parseBookmarksHtml,
  parseChromiumBookmarks,
  parseSavedBookmarks,
  type Bookmark
} from '../shared/bookmarks'
import { readSaved, writeFileAtomic } from './persist'

/** One `Bookmarks` file of a Chromium browser, with the name the import menu shows. */
export type BookmarkSource = { label: string; path: string }

// Folder names under ~/Library/Application Support. Every one of these keeps a JSON file per profile.
const CHROMIUM_BROWSERS: [label: string, folder: string][] = [
  ['Chrome', 'Google/Chrome'],
  ['Brave', 'BraveSoftware/Brave-Browser'],
  ['Edge', 'Microsoft Edge'],
  ['Comet', 'Comet'],
  ['Chromium', 'Chromium'],
  ['Vivaldi', 'Vivaldi']
]

/** The bookmark files of the Chromium browsers installed under `appSupport`. Only files that exist are listed. */
export function findBookmarkSources(appSupport: string): BookmarkSource[] {
  const found: BookmarkSource[] = []
  for (const [label, folder] of CHROMIUM_BROWSERS) {
    const base = join(appSupport, folder)
    let profiles: string[]
    try {
      profiles = readdirSync(base).filter((name) => name === 'Default' || /^Profile \d+$/.test(name))
    } catch {
      continue
    }
    for (const profile of profiles) {
      const path = join(base, profile, 'Bookmarks')
      if (existsSync(path)) found.push({ label: `${label} (${profile})`, path })
    }
  }
  return found
}

// A bookmarks file is at most a few MB. A larger file is not a bookmarks file.
const MAX_FILE_BYTES = 32 * 1024 * 1024

/** Reads bookmarks from a Chromium `Bookmarks` file or an HTML export. Throws a plain message when the file cannot be read. */
export function readBookmarksFile(path: string): Bookmark[] {
  if (statSync(path).size > MAX_FILE_BYTES) throw new Error('The file is too large to be a bookmarks file.')
  const text = readFileSync(path, 'utf8')
  return /^\s*\{/.test(text) ? parseChromiumBookmarks(text) : parseBookmarksHtml(text)
}

export function loadBookmarks(file: string, onBad: (error: unknown) => void): Bookmark[] {
  const text = readSaved(file, 'bookmarks', onBad)
  return text === null ? [] : parseSavedBookmarks(text)
}

export function saveBookmarks(file: string, list: Bookmark[]): void {
  writeFileAtomic(file, JSON.stringify({ version: 1, bookmarks: list }))
}

/** Merges imported bookmarks into the saved list, writes the file and returns the new list with the count added. */
export function importInto(file: string, current: Bookmark[], incoming: Bookmark[]): { all: Bookmark[]; added: number } {
  const merged = mergeBookmarks(current, incoming)
  if (merged.added > 0) saveBookmarks(file, merged.all)
  return merged
}
