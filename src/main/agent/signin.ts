import { withoutLogin } from '../../shared/url'

/** A password field is the strongest sign of a login wall. These URL path words are the next one. */
const SIGNIN_WORDS = new Set([
  'login', 'log-in', 'signin', 'sign-in', 'sign_in', 'sso', 'auth', 'authenticate',
  '2fa', 'mfa', 'two-factor', 'challenge', 'checkpoint', 'captcha', 'passkey'
])
/** A word like `auth` also names the redirect back from a sign-in, which is no wall. */
const RETURN_WORDS = new Set(['callback', 'return', 'success'])
const SIGNIN_HOSTS = new Set(['login', 'signin', 'sso', 'auth'])

export type PageFacts = { url: string; passwordField: boolean }

/** True when a path or host looks like a sign-in page. Guesses from the URL only. */
export function signinUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  const segments = parsed.pathname.toLowerCase().split('/').filter(Boolean)
  if (segments.some((segment) => RETURN_WORDS.has(segment))) return false
  if (SIGNIN_HOSTS.has(parsed.hostname.toLowerCase().split('.')[0] ?? '')) return true
  return segments.some((segment) => SIGNIN_WORDS.has(segment))
}

/** A visible password field or a sign-in URL. A guess: the wait has a timeout and the user can end it. */
export function looksLikeSignin({ url, passwordField }: PageFacts): boolean {
  return passwordField || signinUrl(url)
}

/** The page address without its query and fragment, which can carry a sign-in token, or a name and password. */
export function withoutQuery(url: string): string {
  try {
    const parsed = new URL(withoutLogin(url))
    parsed.search = ''
    parsed.hash = ''
    return parsed.href
  } catch {
    return ''
  }
}

/** Runs in the page. It returns only a boolean, so no field value can leave the page. */
export const PASSWORD_FIELD_PROBE = `(() => {
  const shown = (el) =>
    typeof el.checkVisibility === 'function'
      ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      : el.getClientRects().length > 0
  return Array.from(document.querySelectorAll('input[type="password"]')).some(shown)
})()`

export type WaitOutcome = 'clear' | 'signed-in' | 'continued' | 'timeout' | 'cancelled'

export type WaitOptions = {
  /** True while a wall is up, false when not, null when the page cannot be judged now (it is loading). */
  isWall(): Promise<boolean | null>
  /** Calls back when the page navigates or finishes loading. Returns the unsubscribe function. */
  onPageChange(cb: () => void): () => void
  /** Fires when the user says they are done, for a login page the guess got wrong. */
  released: AbortSignal
  /** Fires when the connection of the agent closes. */
  gone: AbortSignal
  timeoutMs: number
  /** No event reports a DOM-only change, so this recheck covers a site that swaps its form in place. */
  recheckMs: number
}

/**
 * Resolves when the login wall is gone. A navigation wakes it at once. The page is judged only
 * when it is not loading, so a half-loaded page never ends the wait.
 */
export async function waitForSignin(options: WaitOptions): Promise<WaitOutcome> {
  const { isWall, onPageChange, released, gone, timeoutMs, recheckMs } = options
  const deadline = Date.now() + timeoutMs
  // Listening starts before the first look, and a change that lands while the page is being
  // judged must not be lost, so it sets a flag.
  let changed = false
  let wake: (() => void) | null = null
  const poke = () => {
    changed = true
    wake?.()
  }
  const off = onPageChange(poke)
  released.addEventListener('abort', poke)
  gone.addEventListener('abort', poke)
  // A hung page never answers the check, so the timeout and both signals end the look too.
  let giveUp: () => void = () => undefined
  const over = new Promise<null>((resolve) => (giveUp = () => resolve(null)))
  const timeout = setTimeout(giveUp, timeoutMs)
  released.addEventListener('abort', giveUp)
  gone.addEventListener('abort', giveUp)
  const look = () => Promise.race([isWall(), over])
  try {
    if ((await look()) === false) return 'clear'
    for (;;) {
      if (gone.aborted) return 'cancelled'
      if (released.aborted) return 'continued'
      const left = deadline - Date.now()
      if (left <= 0) return 'timeout'
      if (!changed) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, Math.min(left, recheckMs))
          wake = () => {
            clearTimeout(timer)
            resolve()
          }
        })
        wake = null
      }
      changed = false
      if (gone.aborted || released.aborted) continue
      if ((await look()) === false) return 'signed-in'
    }
  } finally {
    off()
    clearTimeout(timeout)
    released.removeEventListener('abort', poke)
    gone.removeEventListener('abort', poke)
    released.removeEventListener('abort', giveUp)
    gone.removeEventListener('abort', giveUp)
  }
}
