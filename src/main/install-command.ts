import { execFile } from 'node:child_process'
import { chmodSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

/** First line after the shebang. A file without it is not ours and is never replaced. */
export const SHIM_MARKER = '# snowy command, written by snowy. Reinstall it from File > Install snowy Command.'

/** Wraps text in single quotes so a path with spaces or quotes stays one word in sh. */
function shQuote(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`
}

/** The shim runs the app's own Electron as Node, so the user needs no separate Node. */
export function shimText(electronPath: string, cliPath: string): string {
  return `#!/bin/sh\n${SHIM_MARKER}\nELECTRON_RUN_AS_NODE=1 exec ${shQuote(electronPath)} ${shQuote(cliPath)} "$@"\n`
}

export function isOurShim(text: string): boolean {
  return text.split('\n')[1] === SHIM_MARKER
}

/** True when `dir` is one of the folders in a PATH value. */
export function isOnPath(dir: string, pathValue: string | undefined): boolean {
  const want = resolve(dir)
  return (pathValue ?? '').split(':').some((entry) => entry !== '' && resolve(entry) === want)
}

/** One command that puts `dir` on the PATH of every new terminal. */
export function pathCommand(shell: string | undefined, dir: string, home: string): string {
  const shown = dir.startsWith(`${home}/`) ? `$HOME${dir.slice(home.length)}` : dir
  const name = basename(shell ?? '')
  if (name === 'fish') return `fish_add_path ${shown}`
  const file = name === 'bash' ? '~/.bash_profile' : '~/.zshrc'
  return `echo 'export PATH="${shown}:$PATH"' >> ${file}`
}

/** True when the shim in `dir` starts this copy of the app. A shim of an app that moved is not current. */
export function isCurrentShim(dir: string, electronPath: string, cliPath: string): boolean {
  try {
    return readFileSync(join(dir, 'snowy'), 'utf8') === shimText(electronPath, cliPath)
  } catch {
    return false
  }
}

export interface InstallResult {
  path: string
  /** True when a shim of ours was already there and got rewritten. */
  replaced: boolean
}

/**
 * Writes the shim into `dir` as `snowy`. It creates the folder and never replaces
 * a file that does not carry our marker, so a user's own `snowy` stays safe.
 */
export function installShim(dir: string, electronPath: string, cliPath: string): InstallResult {
  const path = join(dir, 'snowy')
  mkdirSync(dir, { recursive: true })
  let replaced = false
  try {
    // lstat, so a symlink is judged by itself and never followed.
    if (!lstatSync(path).isFile() || !isOurShim(readFileSync(path, 'utf8'))) {
      throw new Error(`${path} exists and was not made by snowy. Move it away and try again.`)
    }
    replaced = true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  writeFileSync(path, shimText(electronPath, cliPath), { mode: 0o755 })
  chmodSync(path, 0o755)
  return { path, replaced }
}

/**
 * The PATH the user's own terminal has. An app started from Finder gets only the
 * system PATH, so we ask the login shell, the way other desktop apps do.
 * Returns undefined when the shell fails or takes too long.
 */
export function loginShellPath(shell: string, timeoutMs = 5000): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(shell, ['-ilc', 'printenv PATH'], { timeout: timeoutMs, encoding: 'utf8' }, (error, stdout) => {
      // A start file may print banners first, so the PATH is the last line.
      const last = stdout.trim().split('\n').pop()
      done(error || !last ? undefined : last)
    })
  })
}
