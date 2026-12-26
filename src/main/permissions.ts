import { dialog, type BrowserWindow, type Session, type WebContents } from 'electron'

/** Granted without a question. None of them lets a page read anything of the user. */
const FREE = new Set([
  'fullscreen',
  'pointerLock',
  'keyboardLock',
  'clipboard-sanitized-write',
  'screen-wake-lock',
  // Embedded players and sign-in frames ask for these often, and a question about them means nothing to the user.
  'storage-access',
  'top-level-storage-access',
  'mediaKeySystem'
])

/** What a question can be about. A permission with no phrase is refused. */
const PHRASES: Record<string, string> = {
  camera: 'use your camera',
  microphone: 'use your microphone',
  geolocation: 'see your location',
  notifications: 'show notifications',
  'clipboard-read': 'read your clipboard',
  'display-capture': 'record your screen',
  midi: 'use your MIDI devices',
  midiSysex: 'use and reprogram your MIDI devices',
  'idle-detection': 'see when you are away',
  'window-management': 'place windows on your screens',
  fileSystem: 'read and change files you pick',
  openExternal: 'open a link in another app'
}
const MEDIA: Record<string, string> = { video: 'camera', audio: 'microphone' }
/** A question about the screen is open, in any space. */
let askingScreen = false

export type PermissionDeps = {
  window(): BrowserWindow
  /** True for a page that gets only the free permissions, with no question. */
  refused(wc: WebContents): boolean
  /** True for a tab that an agent can use now. Such a page may not start a screen share. */
  agentCanUse(wc: WebContents): boolean
  /** The page got the screen, the camera or the microphone. */
  captures(wc: WebContents): void
}

/** The key of an answer: the origin, or the scheme for a page with none, such as a file. */
export const siteOf = (address: string): string => {
  try {
    const url = new URL(address)
    return url.origin === 'null' ? url.protocol : url.origin
  } catch {
    return address
  }
}

function namesOf(permission: string, media: readonly string[], external?: string): string[] {
  if (permission === 'media' && media.length) return media.map((kind) => MEDIA[kind] ?? permission)
  if (permission === 'openExternal' && external) return [`open ${external.split(':')[0]} links in another app`]
  return [permission]
}

export type SitePermissions = {
  /** The question for a link that snowy itself hands to another app. */
  mayOpenApp(page: string, link: string): Promise<boolean>
  /** What the user answered for a site: each permission, and whether it is allowed. */
  answers(site: string): [name: string, allowed: boolean][]
  /** Changes an answer. Null forgets it, so the site is asked again. */
  set(site: string, name: string, allowed: boolean | null): void
}

/**
 * Electron grants every permission to a session with no handler. A tab of the user asks once per site
 * and keeps the answer until quit, but a yes to the screen holds for one request. A tab of an agent
 * and the spare page get only the free ones.
 */
export function guardPermissions(session: Session, deps: PermissionDeps): SitePermissions {
  const answers = new Map<string, boolean>()
  const asking = new Map<string, Promise<boolean>>()

  function decide(site: string, names: string[]): Promise<boolean> {
    if (names.some((name) => answers.get(`${site} ${name}`) === false)) return Promise.resolve(false)
    const open = names.filter((name) => !answers.has(`${site} ${name}`))
    if (open.length === 0) return Promise.resolve(true)
    // One yes is one capture: a second request for the screen neither joins the question nor waits for it.
    const screen = open.includes('display-capture')
    if (screen && askingScreen) return Promise.resolve(false)
    const id = `${site} ${open.join()}`
    let running = asking.get(id)
    if (!running) {
      running = dialog
        .showMessageBox(deps.window(), {
          type: 'question',
          message: `Allow ${site} to ${open.map((name) => PHRASES[name] ?? name).join(' and ')}?`,
          buttons: ['Deny', 'Allow'],
          defaultId: 0,
          cancelId: 0
        })
        .then(({ response }) => {
          // An old getUserMedia call for the screen skips the macOS picker, so a kept yes would let
          // the site record later with no word.
          for (const name of open) {
            if (response !== 1 || name !== 'display-capture') answers.set(`${site} ${name}`, response === 1)
          }
          return response === 1
        })
        .finally(() => {
          asking.delete(id)
          if (screen) askingScreen = false
        })
      asking.set(id, running)
      if (screen) askingScreen = true
    }
    return running
  }

  session.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (FREE.has(permission)) return callback(true)
    // macOS 15 shows its picker without the display media handler, so the refusal must be here.
    const barred = () => deps.refused(wc) || (permission === 'display-capture' && deps.agentCanUse(wc))
    if (barred()) return callback(false)
    const media = 'mediaTypes' in details ? (details.mediaTypes ?? []) : []
    const external = 'externalURL' in details ? details.externalURL : undefined
    const names = namesOf(permission, media, external)
    // An `open ... links` name is already a phrase.
    if (!names.every((name) => Object.hasOwn(PHRASES, name) || name.startsWith('open '))) return callback(false)
    // Asked again after the answer: the user can share the tab while the question is open.
    decide(siteOf(details.requestingUrl), names).then(
      (yes) => {
        const granted = yes && !barred()
        if (granted && (permission === 'media' || permission === 'display-capture')) deps.captures(wc)
        callback(granted)
      },
      (error: unknown) => {
        console.error('snowy: permission question', error)
        callback(false)
      }
    )
  })

  // `wc` is null for some checks, such as notifications. Then only a site the user allowed passes.
  session.setPermissionCheckHandler((wc, permission, origin, details) => {
    if (FREE.has(permission)) return true
    if (wc && deps.refused(wc)) return false
    const names = namesOf(permission, details.mediaType ? [details.mediaType] : [])
    return names.every((name) => answers.get(`${siteOf(origin)} ${name}`) === true)
  })
  return {
    mayOpenApp: (page, link) => decide(siteOf(page), namesOf('openExternal', [], link)),
    // A site has no space in it, so the first space ends the site.
    answers: (site) => [...answers].flatMap(([key, allowed]) => (key.startsWith(`${site} `) ? [[key.slice(site.length + 1), allowed]] : [])),
    set(site, name, allowed) {
      // A yes to the screen holds for one request, so none is stored here either.
      if (allowed && name === 'display-capture') return
      if (allowed === null) answers.delete(`${site} ${name}`)
      else answers.set(`${site} ${name}`, allowed)
    }
  }
}
