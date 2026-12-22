import { realpathSync } from 'node:fs'
import { readdir, realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { LIST_LIMIT } from '../shared/files'
import type { FileEntry } from '../shared/types'

const SEARCH_LIMIT = 200
const SEARCH_DEPTH = 6
const SEARCH_BUDGET_MS = 1500
const SKIP_IN_SEARCH = new Set(['node_modules', 'Library', 'Pods', 'dist', 'out'])

const byFolderThenName = (a: FileEntry, b: FileEntry) =>
  a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.dir ? -1 : 1

/** True when a real path is a root or below one. Both sides must already be resolved. */
export const withinRoots = (roots: string[], real: string): boolean =>
  roots.some((root) => real === root || real.startsWith(root.endsWith(sep) ? root : root + sep))

/** True when `path` is inside one of `roots` after symlinks and `..` are resolved. */
export async function isInside(roots: string[], path: string): Promise<boolean> {
  const real = await realpath(path).catch(() => null)
  return real !== null && withinRoots(roots, real)
}

/** The real path of `path` when it is inside a root, else null. It does not wait, for a caller that must act inside a native event. */
export function realInsideSync(roots: string[], path: string): string | null {
  try {
    const real = realpathSync(path)
    return withinRoots(roots, real) ? real : null
  } catch {
    return null
  }
}

/** The folders and files directly inside `dir`. Names that start with a dot are left out. */
export async function listDir(dir: string): Promise<FileEntry[]> {
  const items = await readdir(dir, { withFileTypes: true })
  return items
    .filter((item) => !item.name.startsWith('.'))
    .map((item) => ({ name: item.name, path: join(dir, item.name), dir: item.isDirectory() }))
    .sort(byFolderThenName)
    .slice(0, LIST_LIMIT)
}

/** macOS keeps some names decomposed (NFD), and typed text is composed. Both compare as NFC. */
const searchKey = (text: string) => text.normalize('NFC').toLowerCase()

/**
 * Finds names that contain `query` below `root`. It stays on real folders (no symlinks), skips
 * heavy ones, and stops at a result limit or a time budget so a huge folder cannot freeze the app.
 */
export async function searchFiles(root: string, query: string, now = Date.now): Promise<FileEntry[]> {
  const needle = searchKey(query.trim())
  if (!needle) return []
  const found: FileEntry[] = []
  const results = () => found.slice(0, SEARCH_LIMIT).sort(byFolderThenName)
  const started = now()
  let level = [root]
  for (let depth = 0; depth <= SEARCH_DEPTH && level.length > 0; depth++) {
    const next: string[] = []
    for (const dir of level) {
      if (found.length >= SEARCH_LIMIT || now() - started > SEARCH_BUDGET_MS) return results()
      const items = await readdir(dir, { withFileTypes: true }).catch(() => [])
      for (const item of items) {
        if (item.name.startsWith('.')) continue
        const path = join(dir, item.name)
        if (searchKey(item.name).includes(needle)) {
          found.push({ name: item.name, path, dir: item.isDirectory() })
        }
        if (item.isDirectory() && !SKIP_IN_SEARCH.has(item.name)) next.push(path)
      }
    }
    level = next
  }
  return results()
}
