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
    const listener = await run('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fp'])
    const pid = listener === null ? null : parsePid(listener)
    if (pid === null) return null
    const folder = await run('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'])
    const cwd = folder === null ? null : parseCwd(folder)
    if (cwd === null) return null
    const [top, head] = await Promise.all([
      run('/usr/bin/git', ['-C', cwd, 'rev-parse', '--show-toplevel']),
      run('/usr/bin/git', ['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'])
    ])
    const root = top?.trim()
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
