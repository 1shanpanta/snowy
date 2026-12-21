import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { githubRepoUrl, githubUrl, openInCursor, type Run } from './folder-actions'

describe('githubUrl', () => {
  it.each([
    ['git@github.com:owner/repo.git', 'https://github.com/owner/repo'],
    ['git@github.com:owner/repo', 'https://github.com/owner/repo'],
    ['github.com:owner/repo.git', 'https://github.com/owner/repo'],
    ['https://github.com/owner/repo.git', 'https://github.com/owner/repo'],
    ['https://github.com/owner/repo', 'https://github.com/owner/repo'],
    ['https://github.com/owner/repo/', 'https://github.com/owner/repo'],
    ['http://github.com/owner/repo.git', 'https://github.com/owner/repo'],
    ['ssh://git@github.com/owner/repo.git', 'https://github.com/owner/repo'],
    ['ssh://git@github.com:22/owner/repo.git', 'https://github.com/owner/repo'],
    ['git://github.com/owner/repo.git', 'https://github.com/owner/repo'],
    ['https://www.github.com/owner/repo.git', 'https://github.com/owner/repo'],
    ['https://GitHub.com/Owner/Repo.git', 'https://github.com/Owner/Repo'],
    ['  https://github.com/owner/repo.git\n', 'https://github.com/owner/repo'],
    ['https://github.com/owner/my.repo.name.git', 'https://github.com/owner/my.repo.name'],
    ['https://github.com/my-org/repo_1', 'https://github.com/my-org/repo_1']
  ])('turns %s into %s', (remote, expected) => {
    expect(githubUrl(remote)).toBe(expected)
  })

  it('drops credentials from the address', () => {
    const url = githubUrl('https://user:ghp_secret123@github.com/owner/repo.git')
    expect(url).toBe('https://github.com/owner/repo')
    expect(url).not.toContain('ghp_secret123')
  })

  it.each([
    'https://gitlab.com/owner/repo.git',
    'git@bitbucket.org:owner/repo.git',
    'https://github.com.evil.example/owner/repo.git',
    'https://evilgithub.com/owner/repo.git',
    'git@github.com.evil.example:owner/repo.git',
    'https://evil.example/github.com/owner/repo',
    'git@evil.example:github.com:owner/repo',
    'file:///srv/git/repo.git',
    'ftp://github.com/owner/repo.git',
    '/Users/someone/code/repo',
    'C:\\code\\repo',
    ''
  ])('returns null for %s', (remote) => {
    expect(githubUrl(remote)).toBeNull()
  })

  it.each([
    'https://github.com/owner',
    'https://github.com/owner/repo/tree/main',
    'https://github.com/',
    'https://github.com/owner/..',
    'https://github.com/owner/repo name',
    'https://github.com/own er/repo'
  ])('returns null for a path that is not owner and repo: %s', (remote) => {
    expect(githubUrl(remote)).toBeNull()
  })
})

describe('githubRepoUrl', () => {
  it('asks git for origin in that folder, with a time limit, and converts the answer', async () => {
    const seen: { file: string; args: string[]; timeout?: number }[] = []
    const run: Run = async (file, args, options) => {
      seen.push({ file, args, timeout: options?.timeout })
      return { stdout: 'git@github.com:owner/repo.git\n' }
    }
    expect(await githubRepoUrl('/work/repo', run)).toBe('https://github.com/owner/repo')
    expect(seen[0]).toMatchObject({ file: 'git', args: ['-C', '/work/repo', 'remote', 'get-url', 'origin'] })
    expect(seen[0]!.timeout).toBeGreaterThan(0)
  })

  it('is null when git fails, and when the origin is not GitHub', async () => {
    const fails: Run = async () => {
      throw new Error('fatal: not a git repository')
    }
    expect(await githubRepoUrl('/tmp/x', fails)).toBeNull()
    expect(await githubRepoUrl('/tmp/x', async () => ({ stdout: 'https://gitlab.com/a/b.git\n' }))).toBeNull()
  })

  describe('with real git', () => {
    let dir: string
    beforeEach(() => {
      dir = realpathSync(mkdtempSync(join(tmpdir(), 'snowy-git-')))
    })
    afterEach(() => rmSync(dir, { recursive: true, force: true }))

    it('finds the GitHub page of a repo, and nothing for a plain folder or a repo without origin', async () => {
      expect(await githubRepoUrl(dir)).toBeNull()
      execFileSync('git', ['init', '-q', dir])
      expect(await githubRepoUrl(dir)).toBeNull()
      execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'git@github.com:owner/repo.git'])
      expect(await githubRepoUrl(dir)).toBe('https://github.com/owner/repo')
    })
  })
})

describe('openInCursor', () => {
  it('runs `open -a Cursor` with the folder as one argument', async () => {
    const seen: { file: string; args: string[] }[] = []
    await openInCursor('/work/my project', async (file, args) => {
      seen.push({ file, args })
      return { stdout: '' }
    })
    expect(seen).toEqual([{ file: 'open', args: ['-a', 'Cursor', '/work/my project'] }])
  })

  it('rejects when the launcher fails, so the caller can tell the user', async () => {
    await expect(
      openInCursor('/work/repo', async () => {
        throw new Error('Unable to find application named Cursor')
      })
    ).rejects.toThrow(/Cursor/)
  })
})
