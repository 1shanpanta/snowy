import { describe, expect, it } from 'vitest'
import { isNewer, parseLatestRelease } from './update'

describe('isNewer', () => {
  it('compares each part as a number, not as text', () => {
    expect(isNewer('0.1.2', '0.1.1')).toBe(true)
    expect(isNewer('0.10.0', '0.9.9')).toBe(true)
    expect(isNewer('1.0.0', '0.99.99')).toBe(true)
  })
  it('is false for the same or an older version', () => {
    expect(isNewer('0.1.1', '0.1.1')).toBe(false)
    expect(isNewer('0.1.0', '0.1.1')).toBe(false)
  })
  it('accepts a leading v and refuses anything that is not x.y.z', () => {
    expect(isNewer('v0.2.0', '0.1.1')).toBe(true)
    expect(isNewer('0.2.0-beta.1', '0.1.1')).toBe(false)
    expect(isNewer('latest', '0.1.1')).toBe(false)
    expect(isNewer('0.2.0', 'dev')).toBe(false)
  })
})

const URL_OK = 'https://github.com/1shanpanta/snowy/releases/tag/v0.2.0'

describe('parseLatestRelease', () => {
  it('offers a newer release', () => {
    expect(parseLatestRelease({ tag_name: 'v0.2.0', html_url: URL_OK }, '0.1.1')).toEqual({ version: '0.2.0', url: URL_OK })
  })
  it('offers nothing for the current version, a draft or a pre-release', () => {
    expect(parseLatestRelease({ tag_name: 'v0.1.1', html_url: URL_OK }, '0.1.1')).toBeNull()
    expect(parseLatestRelease({ tag_name: 'v0.2.0', html_url: URL_OK, draft: true }, '0.1.1')).toBeNull()
    expect(parseLatestRelease({ tag_name: 'v0.2.0', html_url: URL_OK, prerelease: true }, '0.1.1')).toBeNull()
  })
  it('never offers a page outside the snowy releases', () => {
    expect(parseLatestRelease({ tag_name: 'v0.2.0', html_url: 'https://evil.example/releases/' }, '0.1.1')).toBeNull()
    expect(parseLatestRelease({ tag_name: 'v0.2.0', html_url: 'https://github.com/1shanpanta/snowy-fake/releases/x' }, '0.1.1')).toBeNull()
  })
  it('ignores a body of the wrong shape', () => {
    expect(parseLatestRelease(null, '0.1.1')).toBeNull()
    expect(parseLatestRelease('x', '0.1.1')).toBeNull()
    expect(parseLatestRelease({ message: 'Not Found' }, '0.1.1')).toBeNull()
  })
})
