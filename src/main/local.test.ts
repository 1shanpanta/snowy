import { describe, expect, it, vi } from 'vitest'
import { createLocalLookup, parseCwd, parsePid, runProgram, type Run } from './local'

describe('parsePid and parseCwd', () => {
  it('reads the first pid from lsof output', () => {
    expect(parsePid('p4242\nf12\n')).toBe(4242)
    expect(parsePid('p4242\np99\n')).toBe(4242)
  })
  it('gives null when there is no pid', () => {
    expect(parsePid('')).toBeNull()
    expect(parsePid('pabc\nf1\n')).toBeNull()
  })
  it('reads the working folder, spaces included', () => {
    expect(parseCwd('p4242\nfcwd\nn/Users/me/my repo\n')).toBe('/Users/me/my repo')
  })
  it('gives null when there is no folder', () => {
    expect(parseCwd('p4242\nfcwd\n')).toBeNull()
  })
})

/** A fake machine: port 3000 is served from /work/snowy on a branch, 4000 from a folder with no git. */
const machine = (): Run =>
  vi.fn(async (file, args) => {
    const joined = args.join(' ')
    if (file.endsWith('lsof') && joined.includes('-iTCP:3000')) return 'p10\n'
    if (file.endsWith('lsof') && joined.includes('-iTCP:4000')) return 'p20\n'
    if (file.endsWith('lsof') && joined.includes('-p 10')) return 'p10\nfcwd\nn/work/snowy/web\n'
    if (file.endsWith('lsof') && joined.includes('-p 20')) return 'p20\nfcwd\nn/tmp/plain\n'
    if (file.endsWith('git') && args[1] === '/work/snowy/web') {
      return args.includes('--show-toplevel') ? '/work/snowy\n' : 'feature/x\n'
    }
    return null
  })

describe('runProgram', () => {
  it('runs with a UTF-8 locale when the app has none', async () => {
    for (const name of ['LANG', 'LC_ALL', 'LC_CTYPE']) vi.stubEnv(name, undefined)
    expect(await runProgram('/usr/bin/printenv', ['LC_ALL'])).toBe('en_US.UTF-8\n')
    vi.unstubAllEnvs()
  })
})

describe('createLocalLookup', () => {
  it('finds the repo name and branch of the listener', async () => {
    const lookup = createLocalLookup(machine(), () => 0)
    expect(await lookup(3000)).toEqual({ repo: 'snowy', branch: 'feature/x' })
  })

  it('gives null when nothing listens or the folder is not a repo', async () => {
    const lookup = createLocalLookup(machine(), () => 0)
    expect(await lookup(5000)).toBeNull()
    expect(await lookup(4000)).toBeNull()
  })

  it('gives a null branch for a detached HEAD', async () => {
    const run: Run = async (file, args) => {
      if (file.endsWith('git')) return args.includes('--show-toplevel') ? '/work/snowy\n' : 'HEAD\n'
      return args.includes('-Fp') ? 'p1\n' : 'p1\nfcwd\nn/work/snowy\n'
    }
    expect(await createLocalLookup(run, () => 0)(3000)).toEqual({ repo: 'snowy', branch: null })
  })

  it('keeps the repo when git cannot name a branch yet', async () => {
    const run: Run = async (file, args) => {
      if (file.endsWith('git')) return args.includes('--show-toplevel') ? '/work/snowy\n' : null
      return args.includes('-Fp') ? 'p1\n' : 'p1\nfcwd\nn/work/snowy\n'
    }
    expect(await createLocalLookup(run, () => 0)(3000)).toEqual({ repo: 'snowy', branch: null })
  })

  it('answers from the cache for 30 seconds, then looks again', async () => {
    const run = machine()
    let time = 1000
    const lookup = createLocalLookup(run, () => time)
    await lookup(3000)
    const calls = vi.mocked(run).mock.calls.length
    time += 29_999
    await lookup(3000)
    expect(vi.mocked(run).mock.calls.length).toBe(calls)
    time += 2
    await lookup(3000)
    expect(vi.mocked(run).mock.calls.length).toBe(calls * 2)
  })

  it('keeps a "nothing found" answer in the cache too', async () => {
    const run = machine()
    const lookup = createLocalLookup(run, () => 0)
    await lookup(5000)
    await lookup(5000)
    expect(vi.mocked(run)).toHaveBeenCalledTimes(1)
  })

  it('runs one search for two asks at the same time', async () => {
    const run = machine()
    const lookup = createLocalLookup(run, () => 0)
    const [a, b] = await Promise.all([lookup(3000), lookup(3000)])
    expect(a).toEqual(b)
    expect(vi.mocked(run).mock.calls.filter(([, args]) => args.includes('-Fp'))).toHaveLength(1)
  })

  it('passes a real failure on and does not cache it', async () => {
    let fail = true
    const run: Run = async () => {
      if (fail) throw new Error('spawn lsof ENOENT')
      return null
    }
    const lookup = createLocalLookup(run, () => 0)
    await expect(lookup(3000)).rejects.toThrow('ENOENT')
    fail = false
    expect(await lookup(3000)).toBeNull()
  })
})

describe('runProgram', () => {
  it('gives the output of a program that succeeds', async () => {
    expect(await runProgram('/bin/echo', ['hi'])).toBe('hi\n')
  })
  it('gives null when the program exits with an error', async () => {
    expect(await runProgram('/usr/bin/false', [])).toBeNull()
  })
  it('rejects when the program does not exist', async () => {
    await expect(runProgram('/nonexistent/program', [])).rejects.toThrow()
  })
})
