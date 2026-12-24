import { MAX_BOOKMARKS, pageBookmark, withoutLogin, type Bookmark } from '../shared/bookmarks'
import { clip } from '../shared/clip'
import { hashRoute, pageKey } from '../shared/url'

export type PageBookmarkDeps = {
  list(): Bookmark[]
  /** False when the list could not be saved. It tells the user why. */
  save(list: Bookmark[]): boolean
  /** The tab whose page is on screen and did load. */
  page(): { title: string; url: string } | undefined
  notify(text: string): void
}

/** Where a bookmark was in the list, so that it can go back there. */
type Place = [at: number, bookmark: Bookmark]

// The same rule as the reuse of a tab, so a route in the hash is a page of its own.
const keyOfPage = (url: string): string => pageKey(withoutLogin(url)) + hashRoute(url)

/** The star in the address field and Cmd+D. */
export class PageBookmark {
  private indexed: Bookmark[] | undefined
  private keys = new Set<string>()
  /** What the star removed, by page, until snowy quits. */
  private removed = new Map<string, Place[]>()

  constructor(private deps: PageBookmarkDeps) {}

  /** Null when there is no page to bookmark. Each state asks, so the list is read only after it changed. */
  state(): boolean | null {
    const page = this.front()
    if (!page) return null
    const list = this.deps.list()
    if (list !== this.indexed) {
      this.indexed = list
      this.keys = new Set(list.map((bookmark) => keyOfPage(bookmark.url)))
    }
    return this.keys.has(keyOfPage(page.url))
  }

  /** Adds the page on screen, or removes each bookmark of it. A second press puts removed ones back. */
  toggle(): void {
    const page = this.front()
    if (!page) return this.deps.notify('Open a web page to bookmark it')
    const key = keyOfPage(page.url)
    const list = this.deps.list()
    const found = list.flatMap((bookmark, at): Place[] => (keyOfPage(bookmark.url) === key ? [[at, bookmark]] : []))
    if (found.length > 0) return this.remove(key, list, found)
    const past = this.removed.get(key)
    if (!past && list.length >= MAX_BOOKMARKS) return this.deps.notify('The bookmark list is full')
    const next = [...list]
    for (const [at, bookmark] of past ?? [[next.length, page] satisfies Place]) next.splice(at, 0, bookmark)
    if (!this.deps.save(next) || !past) return
    this.removed.delete(key)
    // Takes the place of the notice that says it is removed.
    this.deps.notify(past.length === 1 ? 'Bookmark restored' : `${past.length} bookmarks restored`)
  }

  private front(): Bookmark | null {
    const page = this.deps.page()
    return page ? pageBookmark(page.title, page.url) : null
  }

  private remove(key: string, list: Bookmark[], found: Place[]): void {
    const gone = new Set(found.map(([, bookmark]) => bookmark))
    if (!this.deps.save(list.filter((bookmark) => !gone.has(bookmark)))) return
    this.removed.set(key, found)
    const what = found.length === 1 ? `bookmark "${clip(found[0]![1].title, 40, '...')}"` : `${found.length} bookmarks of this page`
    this.deps.notify(`Removed ${what}. Press the star again to undo`)
  }
}
