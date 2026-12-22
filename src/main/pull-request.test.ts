import { describe, expect, it } from 'vitest'
import { isCommentMedia, isPullRequestUrl } from './pull-request'

describe('isPullRequestUrl', () => {
  it('takes every page of one pull request', () => {
    for (const path of ['pull/7', 'pull/7/', 'pull/123/files', 'pull/7#issuecomment-1', 'pull/7?diff=split']) {
      expect(isPullRequestUrl(`https://github.com/acme/app/${path}`), path).toBe(true)
    }
  })

  it('refuses other pages of github.com', () => {
    for (const path of ['acme/app', 'acme/app/pulls', 'acme/app/issues/7', 'acme/app/pull/new', 'acme/app/pull/7a', 'pull/7', 'a/b/c/pull/7']) {
      expect(isPullRequestUrl(`https://github.com/${path}`), path).toBe(false)
    }
  })

  it('refuses another host, scheme or port', () => {
    for (const url of [
      'http://github.com/acme/app/pull/7',
      'https://github.com.example.test/acme/app/pull/7',
      'https://gist.github.com/acme/app/pull/7',
      'https://github.com:8443/acme/app/pull/7',
      'https://example.test/?u=https://github.com/acme/app/pull/7',
      'not a url'
    ]) {
      expect(isPullRequestUrl(url), url).toBe(false)
    }
  })
})

describe('isCommentMedia', () => {
  it('takes the pictures and videos GitHub accepts', () => {
    for (const name of ['a.png', 'a.JPG', 'a.jpeg', 'a.gif', 'a.svg', 'a.mp4', 'a.mov', 'a.webm']) {
      expect(isCommentMedia(`/d/${name}`), name).toBe(true)
    }
  })

  it('refuses other files', () => {
    for (const name of ['a.txt', 'a.pdf', 'a.webp', 'a.mp4.zip', 'mp4']) expect(isCommentMedia(`/d/${name}`), name).toBe(false)
  })
})
