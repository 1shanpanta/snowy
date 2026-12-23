/** Copies the logins of one space to another: the files of its session, and the cookies that are only in memory. */
import type { Cookie, Session } from 'electron'
import { constants, cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const TRIES = 10

const children = (from: string, folder: string): string[] =>
  existsSync(join(from, folder)) ? readdirSync(join(from, folder)).map((name) => join(folder, name)) : []

/** The paths to copy, in sets that must fit together: a database and its journal, or its blobs. */
function databases(from: string): string[][] {
  const sites = new Set(children(from, 'IndexedDB').map((path) => path.replace(/\.(leveldb|blob)$/, '')))
  return [
    ['Cookies', 'Cookies-journal'],
    ['Local Storage/leveldb'],
    ...[...sites].map((site) => [`${site}.leveldb`, `${site}.blob`])
  ]
}

/** What must stay the same during a copy. */
function state(from: string, paths: string[]): string {
  const lines = paths.map((path) => {
    const { size, mtimeMs } = statSync(join(from, path))
    // Names only for LevelDB: it appends to its log, which is safe to copy, and a busy page does so all the time.
    return path.startsWith('Cookies') ? `${path} ${size} ${mtimeMs}` : [path, ...children(from, path)].join('\n')
  })
  return lines.join('\n')
}

/**
 * Copies one database at a time, again until no file came, went or changed on the way. Each try blocks
 * the app on purpose: with a pause inside, a page that writes a lot changes its files in every try.
 */
export async function copyFiles(from: string, to: string): Promise<void> {
  rmSync(to, { recursive: true, force: true })
  mkdirSync(to, { recursive: true })
  for (const all of databases(from)) await copyDatabase(from, to, all)
}

async function copyDatabase(from: string, to: string, all: string[]): Promise<void> {
  for (let n = 0; n < TRIES; n++) {
    await sleep(n && 50)
    try {
      const paths = all.filter((path) => existsSync(join(from, path)))
      const before = state(from, paths)
      for (const path of paths) {
        rmSync(join(to, path), { recursive: true, force: true })
        cpSync(join(from, path), join(to, path), { recursive: true, mode: constants.COPYFILE_FICLONE })
      }
      if (state(from, paths) === before) return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  throw new Error('a page keeps saving data. Try again.')
}

/** The cookies with no end date. They are never in the file. This also writes the rest of the session to disk. */
export async function memoryCookies(session: Session): Promise<Cookie[]> {
  session.flushStorageData()
  await session.cookies.flushStore()
  return (await session.cookies.get({})).filter((cookie) => cookie.session)
}

export async function addCookies(session: Session, cookies: Cookie[]): Promise<void> {
  for (const { name, value, domain = '', hostOnly, path = '/', secure = false, httpOnly, sameSite } of cookies) {
    try {
      await session.cookies.set({
        url: `${secure ? 'https' : 'http'}://${domain.replace(/^\./, '')}${path}`,
        name,
        value,
        // A domain widens a host-only cookie to subdomains, and a __Host- cookie with one is refused.
        ...(hostOnly ? {} : { domain }),
        path,
        secure,
        httpOnly,
        sameSite
      })
    } catch {
      // One refused cookie must not cost the rest.
    }
  }
}
