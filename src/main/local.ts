import { execFile } from 'node:child_process'
import { basename } from 'node:path'
import type { LocalSource } from '../shared/types'

/** Runs a program and gives its output. Gives null when the program ran and exited with an error, such as "no match". */
export type Run = (file: string, args: string[]) => Promise<string | null>

const CACHE_MS = 30_000
const RUN_TIMEOUT_MS = 2000

/** The first process id in `lsof -Fp` output. */
export const parsePid = (out: string): number | null => {
  const line = out.split('\n').find((l) => /^p\d+$/.test(l))
  return line ? Number(line.slice(1)) : null
}

/** The working folder in `lsof -Fn` output. */
export const parseCwd = (out: string): string | null => {
  const line = out.split('\n').find((l) => l.startsWith('n/'))
  return line ? line.slice(1) : null
}

/** The user id in `lsof -Fu` output. */
export const parseUid = (out: string): number | null => {
  const line = out.split('\n').find((l) => /^u\d+$/.test(l))
  return line ? Number(line.slice(1)) : null
}

/** A process and every parent of it, from `ps -axo pid=,ppid=` output. */
export function lineage(out: string, pid: number): Set<number> {
  const parents = new Map(out.split('\n').map((line) => line.trim().split(/\s+/).map(Number) as [number, number]))
  const found = new Set<number>()
  for (let at: number | undefined = pid; at !== undefined && at > 1 && !found.has(at); at = parents.get(at)) {
    found.add(at)
  }
  return found
}

/** The process that listens on a local port now, with its user and its working folder. */
async function findListener(run: Run, port: number): Promise<{ pid: number; uid: number | null; cwd: string } | null> {
  const listener = await run('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpu'])
  const pid = listener === null ? null : parsePid(listener)
  if (listener === null || pid === null) return null
  const folder = await run('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'])
  const cwd = folder === null ? null : parseCwd(folder)
  return cwd === null ? null : { pid, uid: parseUid(listener), cwd }
}

const repoRoot = async (run: Run, cwd: string): Promise<string | null> =>
  (await run('/usr/bin/git', ['-C', cwd, 'rev-parse', '--show-toplevel']))?.trim() || null

/** This app: its process id and its user. */
type Self = { pid: number; uid: number }

/**
 * The listener of a port that snowy may stop: a process of this user, in a git repo, that is not snowy
 * and not a parent of snowy. Gives null for any other case.
 */
export async function findStoppable(run: Run, port: number, self: Self): Promise<{ pid: number; root: string } | null> {
  const listener = await findListener(run, port)
  // A pid of 0 or 1 is never a server, and `kill` reads 0 as a whole process group.
  if (!listener || listener.pid <= 1 || listener.uid !== self.uid) return null
  const table = await run('/bin/ps', ['-axo', 'pid=,ppid='])
  if (table === null || lineage(table, self.pid).has(listener.pid)) return null
  const root = await repoRoot(run, listener.cwd)
  return root === null ? null : { pid: listener.pid, root }
}

const STOP_WAIT_MS = 3000

/**
 * Sends SIGTERM to the listener that the port has now, only when it still runs from the same repo.
 * Gives false when the port has a listener 3 seconds later.
 */
export async function stopServer(
  run: Run,
  server: { port: number; root: string },
  self: Self,
  kill: (pid: number, signal: 'SIGTERM') => void,
  wait: (ms: number) => Promise<unknown>
): Promise<boolean> {
  const now = await findStoppable(run, server.port, self)
  if (now?.root === server.root) kill(now.pid, 'SIGTERM')
  await wait(STOP_WAIT_MS)
  return (await findListener(run, server.port)) === null
}

/** `execFile` runs the program directly, with no shell. A non-zero exit is an answer. A missing program or a timeout is an error. */
export const runProgram: Run = (file, args) =>
  new Promise((resolve, reject) => {
    // An app started from Finder has no locale, and lsof then escapes every non-ASCII folder name.
    const env = { ...process.env, LC_ALL: 'en_US.UTF-8' }
    execFile(file, args, { env, timeout: RUN_TIMEOUT_MS, maxBuffer: 1 << 16 }, (error, stdout) => {
      if (!error) return resolve(stdout)
      return typeof error.code === 'number' ? resolve(null) : reject(error)
    })
  })

/**
 * Finds the repo and branch of the program that listens on a local port: the listener's pid, its working
 * folder, then git. Each answer is kept for 30 seconds, and two asks for one port share one search.
 */
export function createLocalLookup(run: Run, now: () => number) {
  const cache = new Map<number, { at: number; source: LocalSource | null }>()
  const searching = new Map<number, Promise<LocalSource | null>>()

  async function search(port: number): Promise<LocalSource | null> {
    const listener = await findListener(run, port)
    if (!listener) return null
    const [root, head] = await Promise.all([
      repoRoot(run, listener.cwd),
      run('/usr/bin/git', ['-C', listener.cwd, 'rev-parse', '--abbrev-ref', 'HEAD'])
    ])
    if (!root) return null
    const branch = head?.trim()
    return { repo: basename(root), branch: branch && branch !== 'HEAD' ? branch : null }
  }

  return (port: number): Promise<LocalSource | null> => {
    const hit = cache.get(port)
    if (hit && now() - hit.at < CACHE_MS) return Promise.resolve(hit.source)
    const running = searching.get(port)
    if (running) return running
    const started = search(port)
      .then((source) => {
        cache.set(port, { at: now(), source })
        return source
      })
      .finally(() => searching.delete(port))
    searching.set(port, started)
    return started
  }
}

export const lookupLocal = createLocalLookup(runProgram, Date.now)
