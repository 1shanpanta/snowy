import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const GIT_TIMEOUT_MS = 2000
const GITHUB_HOSTS = new Set(['github.com', 'www.github.com'])
const REMOTE_PROTOCOLS = new Set(['https:', 'http:', 'ssh:', 'git:', 'git+ssh:', 'ssh+git:'])
const OWNER = /^[\w-]+$/
const REPO = /^[\w.-]+$/
/** `git@github.com:owner/repo.git`, with or without the user part. */
const SCP_FORM = /^(?:[\w.-]+@)?([\w.-]+):(.*)$/

/** Runs a program with no shell. Tests swap it for a fake, so no real program starts. */
export type Run = (file: string, args: string[], options?: { timeout?: number }) => Promise<{ stdout: string }>

const runFile = promisify(execFile)
const defaultRun: Run = (file, args, options) => runFile(file, args, { ...options, encoding: 'utf8' })

/**
 * The https page of a GitHub remote, or null for any other host or shape. It reads the ssh and
 * https forms. Credentials, a port, `.git` and a trailing slash are dropped.
 */
export function githubUrl(remote: string): string | null {
  const text = remote.trim()
  let host: string
  let path: string
  const scp = SCP_FORM.exec(text)
  if (scp && !text.includes('://')) {
    host = scp[1]!.toLowerCase()
    path = scp[2]!
  } else {
    let url: URL
    try {
      url = new URL(text)
    } catch {
      return null
    }
    if (!REMOTE_PROTOCOLS.has(url.protocol)) return null
    host = url.hostname.toLowerCase()
    path = url.pathname
  }
  if (!GITHUB_HOSTS.has(host)) return null
  const parts = path.replace(/^\/+|\/+$/g, '').split('/')
  if (parts.length !== 2) return null
  const [owner, rawRepo] = parts as [string, string]
  const repo = rawRepo.replace(/\.git$/, '')
  if (!OWNER.test(owner) || !REPO.test(repo) || repo === '.' || repo === '..') return null
  return `https://github.com/${owner}/${repo}`
}

/** The GitHub page of the repo a folder belongs to, or null when it is no repo or its origin is elsewhere. */
export async function githubRepoUrl(folder: string, run: Run = defaultRun): Promise<string | null> {
  try {
    const { stdout } = await run('git', ['-C', folder, 'remote', 'get-url', 'origin'], { timeout: GIT_TIMEOUT_MS })
    return githubUrl(stdout)
  } catch {
    // Not a repo, no origin, git missing or too slow: the menu simply leaves the item out.
    return null
  }
}

/** Opens a folder in Cursor. It rejects when Cursor is missing. */
export async function openInCursor(folder: string, run: Run = defaultRun): Promise<void> {
  await run('open', ['-a', 'Cursor', folder])
}
