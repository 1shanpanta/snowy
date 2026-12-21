import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installShim, isOnPath, isOurShim, loginShellPath, pathAdvice, shimText } from './install-command'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'snowy-install-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('shimText', () => {
  it('runs the app Electron as Node with the arguments passed through', () => {
    const cli = join(dir, 'snowy.js')
    writeFileSync(cli, 'console.log(process.argv.slice(2).join("|"))')
    const shim = join(dir, 'snowy')
    // Plain node stands in for Electron, so the test needs no app.
    writeFileSync(shim, shimText(process.execPath, cli), { mode: 0o755 })
    expect(execFileSync(shim, ['connect', 'a b'], { encoding: 'utf8' }).trim()).toBe('connect|a b')
  })
  it('keeps a path with a space and a quote as one word', () => {
    const cli = join(dir, "it's here", 'snowy.js')
    expect(shimText('/App Dir/Electron', cli)).toContain(`'/App Dir/Electron' '${dir}/it'\\''s here/snowy.js'`)
  })
})

describe('isOurShim', () => {
  it('accepts the text we write and nothing else', () => {
    expect(isOurShim(shimText('/e', '/c'))).toBe(true)
    expect(isOurShim('#!/bin/sh\nexec something-else\n')).toBe(false)
    expect(isOurShim('')).toBe(false)
  })
})

describe('isOnPath', () => {
  it('finds the folder, ignoring a trailing slash', () => {
    expect(isOnPath('/home/u/.local/bin', '/usr/bin:/home/u/.local/bin/:/bin')).toBe(true)
  })
  it('does not match a folder with the same prefix', () => {
    expect(isOnPath('/home/u/.local/bin', '/usr/bin:/home/u/.local/bin2')).toBe(false)
  })
  it('handles a missing or empty PATH', () => {
    expect(isOnPath('/home/u/.local/bin', undefined)).toBe(false)
    expect(isOnPath('/home/u/.local/bin', '')).toBe(false)
  })
})

describe('pathAdvice', () => {
  it('gives an export line for zsh and a fish line for fish', () => {
    expect(pathAdvice('/bin/zsh', '/Users/u/.local/bin', '/Users/u')).toEqual({
      file: '~/.zshrc',
      line: 'export PATH="$HOME/.local/bin:$PATH"'
    })
    expect(pathAdvice('/opt/homebrew/bin/fish', '/Users/u/.local/bin', '/Users/u').line).toBe(
      'fish_add_path $HOME/.local/bin'
    )
  })
  it('uses the bash start file for bash', () => {
    expect(pathAdvice('/bin/bash', '/Users/u/.local/bin', '/Users/u').file).toBe('~/.bash_profile')
  })
})

describe('installShim', () => {
  it('creates the folder and an executable shim', () => {
    const bin = join(dir, 'nested', 'bin')
    const { path, replaced } = installShim(bin, '/e', '/c')
    expect(replaced).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe(shimText('/e', '/c'))
    expect(statSync(path).mode & 0o111).not.toBe(0)
  })
  it('rewrites a shim of ours, so a moved app can be fixed', () => {
    installShim(dir, '/old', '/c')
    const { path, replaced } = installShim(dir, '/new', '/c')
    expect(replaced).toBe(true)
    expect(readFileSync(path, 'utf8')).toContain("'/new'")
  })
  it('refuses to overwrite a file that is not ours', () => {
    const own = join(dir, 'snowy')
    writeFileSync(own, '#!/bin/sh\necho mine\n')
    chmodSync(own, 0o755)
    expect(() => installShim(dir, '/e', '/c')).toThrow('not made by snowy')
    expect(readFileSync(own, 'utf8')).toBe('#!/bin/sh\necho mine\n')
  })
  it('refuses a symlink and leaves its target alone', () => {
    const target = join(dir, 'target')
    writeFileSync(target, shimText('/e', '/c'))
    symlinkSync(target, join(dir, 'snowy'))
    expect(() => installShim(dir, '/new', '/c')).toThrow('not made by snowy')
    expect(readFileSync(target, 'utf8')).toBe(shimText('/e', '/c'))
  })
})

describe('loginShellPath', () => {
  function fakeShell(body: string): string {
    const file = join(dir, 'shell')
    writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
    return file
  }
  it('takes the last line, after any banner from a start file', async () => {
    expect(await loginShellPath(fakeShell('echo welcome\necho /a:/b'))).toBe('/a:/b')
  })
  it('gives up when the shell fails', async () => {
    expect(await loginShellPath(fakeShell('exit 1'))).toBeUndefined()
  })
  it('gives up when the shell is too slow', async () => {
    expect(await loginShellPath(fakeShell('sleep 5'), 100)).toBeUndefined()
  })
})
