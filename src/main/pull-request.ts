// "Add to Pull Request" of the files panel: a picture or a video goes to the comment box of the open pull
// request, and GitHub's own page uploads it. Nothing is ever submitted.
import type { WebContents } from 'electron'
import { setFileOnSelector } from './agent/cdp'

/** The file input of the new comment form. The reply forms of a review have another id and class. */
const COMMENT_INPUT = 'input[type="file"]#fc-new_comment_field, form.js-new-comment-form input[type="file"]'

/** True for a page of one pull request on github.com. */
export function isPullRequestUrl(url: string): boolean {
  try {
    const { origin, pathname } = new URL(url)
    return origin === 'https://github.com' && /^\/[^/]+\/[^/]+\/pull\/\d+(\/|$)/.test(pathname)
  } catch {
    return false
  }
}

/** True for a picture or a video that GitHub takes in a comment. */
export const isCommentMedia = (path: string): boolean => /\.(png|jpe?g|gif|svg|mp4|mov|webm)$/i.test(path)

export async function addToPullRequest(wc: WebContents, path: string, notify: (text: string) => void): Promise<void> {
  try {
    // The address is read again at the write: the page can move while the menu is open.
    const added = await setFileOnSelector(wc, COMMENT_INPUT, path, () => isPullRequestUrl(wc.getURL()))
    if (!added) notify('No comment box on this page. Sign in to GitHub and open the conversation')
  } catch (error) {
    console.error('snowy: add to pull request', error)
    notify('Could not add the file. Close DevTools on the page first')
  }
}
