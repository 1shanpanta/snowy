import { app, type AuthenticationResponseDetails, type AuthInfo, type BrowserWindow, type WebContents } from 'electron'
import { askSignIn, type SignIn } from './prompt'

/** Wrong answers before the page gets no more questions. */
const MAX_TRIES = 3

/** The address a request has: no fragment, and no name or password. */
function bare(address: string): string {
  if (!URL.canParse(address)) return ''
  const url = new URL(address)
  url.hash = ''
  url.username = ''
  url.password = ''
  return url.href
}

const originOf = (address: string): string => (URL.canParse(address) ? new URL(address).origin : '')

/**
 * `heading` is where the main frame goes while it loads. `told` lasts until the tab navigates. `tries` and
 * `refused` also last while the page loads its own site again.
 */
type Page = { heading: string; told: boolean; tries: Map<string, number>; refused: Set<string> }

export type SignInDeps = {
  window(): BrowserWindow
  /** The tab that shows this page. */
  tabOf(wc: WebContents): { id: string; profileId: string; owner: string | null } | undefined
  /** The page the user looks at now. */
  front(): WebContents | undefined
  /** True while an agent can use the tab. */
  shared(tabId: string): boolean
  /** True while the user has taken the tab over. */
  taken(tabId: string): boolean
  notify(text: string): void
}

/**
 * Asks for the name and password of a site or a proxy. Only the page in front of the user asks, and only
 * for its own site. Chromium keeps a good answer for the session of the space, and snowy keeps none.
 */
export function guardSignIn(deps: SignInDeps) {
  const pages = new WeakMap<WebContents, Page>()
  let open: { key: string; wc: WebContents; answer: Promise<SignIn | null>; gone: AbortController } | null = null

  function dismiss(wc: WebContents): void {
    if (open?.wc !== wc) return
    open.gone.abort()
    open = null
  }

  /** Takes the question away when its page is no longer in front. */
  function check(): void {
    if (open && deps.front() !== open.wc) dismiss(open.wc)
  }

  async function decide(wc: WebContents | null, details: AuthenticationResponseDetails, auth: AuthInfo): Promise<SignIn | null> {
    if (!wc) return null
    const tab = deps.tabOf(wc)
    const page = pages.get(wc)
    if (!tab || !page || deps.front() !== wc) return null
    const url = new URL(details.url)
    // An image or a frame of another site must not get the user to type a password for it.
    const own =
      auth.isProxy ||
      url.origin === originOf(wc.mainFrame.url) ||
      (details.isRequestForNavigation && bare(details.url) === page.heading)
    if (!own) return null
    // An agent can move this tab, and nothing an agent does may open a window.
    if (deps.shared(tab.id)) {
      // Once for each page: it can refuse many images at a time.
      if (!page.told) deps.notify('Take over the tab to sign in')
      page.told = true
      return null
    }
    // A tab that an agent opened stays its own after the agent is gone, until the user takes it.
    if (tab.owner !== null && !deps.taken(tab.id)) return null
    const server = auth.isProxy ? `proxy ${auth.host}:${auth.port}` : url.origin
    const key = `${server} ${auth.realm}`
    // One question at a time. A request for the same place waits for its answer.
    if (open) return open.key === key && open.wc === wc ? open.answer : null
    // By server: it picks the realm, so a new realm each time would bring the card back after every Cancel.
    const tries = page.tries.get(server) ?? 0
    if (!details.firstAuthAttempt && tries >= MAX_TRIES) page.refused.add(server)
    if (page.refused.has(server)) return null

    const gone = new AbortController()
    const window = deps.window()
    // The card is a child of the window, so a close takes it too. A hidden window leaves no page to ask for.
    window.on('hide', check)
    const answer = askSignIn(
      {
        kind: 'sign-in',
        host: auth.isProxy ? `${auth.host}:${auth.port}` : url.host,
        proxy: auth.isProxy,
        insecure: !auth.isProxy && url.protocol === 'http:',
        wrong: !details.firstAuthAttempt
      },
      window,
      gone.signal
    )
      .then((found) => {
        if (found) page.tries.set(server, tries + 1)
        // A question that snowy took away is not a no of the user.
        else if (!gone.signal.aborted) page.refused.add(server)
        return found
      })
      .finally(() => {
        if (open?.gone === gone) open = null
        window.off('hide', check)
      })
    open = { key, wc, answer, gone }
    return answer
  }

  app.on('login', (event, wc, details, auth, callback) => {
    event.preventDefault()
    // A call with nothing cancels, and the page shows the answer of the server.
    decide(wc, details, auth).then(
      (found) => (found ? callback(found.name, found.password) : callback()),
      (error: unknown) => {
        console.error('snowy: sign-in', error)
        callback()
      }
    )
  })

  return {
    check,
    /** Call for every page view. */
    watch(wc: WebContents): void {
      const page: Page = { heading: '', told: false, tries: new Map(), refused: new Set() }
      pages.set(wc, page)
      wc.on('did-start-navigation', ({ url, isMainFrame, isSameDocument, initiator }) => {
        if (!isMainFrame || isSameDocument) return
        page.heading = bare(url)
        page.told = false
        // A 401 page with a meta refresh must not bring the card back after every Cancel.
        if (!initiator || originOf(url) !== originOf(wc.mainFrame.url)) {
          page.tries.clear()
          page.refused.clear()
        }
        dismiss(wc)
      })
      wc.on('did-redirect-navigation', ({ url, isMainFrame }) => {
        if (isMainFrame) page.heading = bare(url)
      })
      wc.on('did-stop-loading', () => (page.heading = ''))
      wc.once('destroyed', () => dismiss(wc))
    }
  }
}
