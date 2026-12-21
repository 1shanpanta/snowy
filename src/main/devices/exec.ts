import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import { DeviceError } from './types'

/** Runs a program with no shell and returns its stdout. Throws a DeviceError on failure. */
export type Run = (file: string, args: string[], options?: { timeoutMs?: number }) => Promise<Buffer>

const DEFAULT_TIMEOUT_MS = 15_000
const MAX_OUTPUT = 32 * 1024 * 1024

/** An app started from the Dock gets a short PATH, so the usual tool folders are added. */
export function toolPath(current: string | undefined, home: string): string {
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', join(home, '.local', 'bin')]
  return [...extra, ...(current ? current.split(delimiter) : [])].join(delimiter)
}

export const run: Run = (file, args, options) =>
  new Promise((resolve, reject) => {
    const env = { ...process.env, PATH: toolPath(process.env['PATH'], homedir()) }
    execFile(
      file,
      args,
      { encoding: 'buffer', timeout: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS, maxBuffer: MAX_OUTPUT, env },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout)
        const name = basename(file)
        if ('code' in error && error.code === 'ENOENT') return reject(new DeviceError(`${name} is not installed.`))
        if (error.killed) return reject(new DeviceError(`${name} timed out.`))
        const detail = stderr.toString().trim().split('\n')[0] ?? ''
        reject(new DeviceError(`${name} failed${detail ? `: ${detail}` : '.'}`))
      }
    )
  })
