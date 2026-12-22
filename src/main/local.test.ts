import { describe, expect, it, vi } from 'vitest'
import { createLocalLookup, findStoppable, lineage, parseCwd, parsePid, runProgram, stopServer, type Run } from './local'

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
      return args.includes('-Fpu') ? 'p1\n' : 'p1\nfcwd\nn/work/snowy\n'
    }
    expect(await createLocalLookup(run, () => 0)(3000)).toEqual({ repo: 'snowy', branch: null })
  })

  it('keeps the repo when git cannot name a branch yet', async () => {
    const run: Run = async (file, args) => {
      if (file.endsWith('git')) return args.includes('--show-toplevel') ? '/work/snowy\n' : null
      return args.includes('-Fpu') ? 'p1\n' : 'p1\nfcwd\nn/work/snowy\n'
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
    expect(vi.mocked(run).mock.calls.filter(([, args]) => args.includes('-Fpu'))).toHaveLength(1)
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

/** snowy is pid 900, started by 800. `listener` is what lsof says about port 3000, or null for no listener. */
const host =
  (listener: { pid: number; uid: number; cwd: string } | null): Run =>
  async (file, args) => {
    if (file.endsWith('ps')) return '  800     1\n  900   800\n'
    if (file.endsWith('git')) return args[1]?.startsWith('/work/shop') ? '/work/shop\n' : null
    if (!listener) return null
    return args.includes('-Fpu') ? `p${listener.pid}\nu${listener.uid}\nf3\n` : `p${listener.pid}\nfcwd\nn${listener.cwd}\n`
  }
const self = { pid: 900, uid: 501 }
const web = { pid: 10, uid: 501, cwd: '/work/shop/web' }

describe('lineage', () => {
  it('holds the process and each parent up to launchd', () => {
    expect([...lineage('1 0\n800 1\n900 800\n950 900\n', 900)]).toEqual([900, 800])
  })
})

describe('findStoppable', () => {
  it('gives the listener and the root of its repo', async () => {
    expect(await findStoppable(host(web), 3000, self)).toEqual({ pid: 10, root: '/work/shop' })
  })

  it.each([
    ['nothing listens', null],
    ['another user owns it', { ...web, uid: 0 }],
    ['it is snowy', { ...web, pid: 900 }],
    ['it is a parent of snowy', { ...web, pid: 800 }],
    ['its pid is 0', { ...web, pid: 0 }],
    ['its pid is 1', { ...web, pid: 1 }],
    ['its folder is in no repo', { ...web, cwd: '/tmp' }]
  ])('gives null when %s', async (_name, listener) => {
    expect(await findStoppable(host(listener), 3000, self)).toBeNull()
  })

  it('gives null when the list of processes cannot be read', async () => {
    const run = host(web)
    expect(await findStoppable(async (file, args) => (file.endsWith('ps') ? null : run(file, args)), 3000, self)).toBeNull()
  })
})

describe('stopServer', () => {
  const server = { port: 3000, root: '/work/shop' }
  const wait = async () => undefined

  it('sends SIGTERM to the listener, and reports success once nothing listens', async () => {
    let listener: typeof web | null = web
    const kill = vi.fn(() => void (listener = null))
    const waited: number[] = []
    const run: Run = (file, args) => host(listener)(file, args)
    expect(await stopServer(run, server, self, kill, async (ms) => waited.push(ms))).toBe(true)
    expect(kill.mock.calls).toEqual([[10, 'SIGTERM']])
    expect(waited).toEqual([3000])
  })

  it('reports a server that still listens', async () => {
    const kill = vi.fn()
    expect(await stopServer(host(web), server, self, kill, wait)).toBe(false)
    expect(kill).toHaveBeenCalledOnce()
  })

  it('signals nothing when the port now serves another repo', async () => {
    const kill = vi.fn()
    expect(await stopServer(host(web), { port: 3000, root: '/elsewhere/shop' }, self, kill, wait)).toBe(false)
    expect(kill).not.toHaveBeenCalled()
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
