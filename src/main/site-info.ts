import { Menu, type BrowserWindow, type Session, type WebContents } from 'electron'
import { CONNECTION_TEXT, type Connection } from '../shared/connection'
import { isLoopback } from './certificates'
import { siteOf, type SitePermissions } from './permissions'

/** A page can go on with these after the answer changed, until it loads again. */
const LIVE = new Set(['camera', 'microphone', 'geolocation'])

const LABELS: Record<string, string> = {
  camera: 'Camera',
  microphone: 'Microphone',
  geolocation: 'Location',
  notifications: 'Notifications',
  'clipboard-read': 'Read clipboard',
  'display-capture': 'Screen recording',
  midi: 'MIDI devices',
  midiSysex: 'MIDI reprogramming',
  'idle-detection': 'Idle detection',
  'window-management': 'Window placement',
  fileSystem: 'Files you pick'
}

export type SiteInfoDeps = {
  window(): BrowserWindow
  onChange(): void
  /** True for an address that opened with a certificate Chromium refused. */
  untrusted(address: string): boolean
  permissions(session: Session): SitePermissions | undefined
  /** The pages of the user's own tabs. */
  userPages(): WebContents[]
  spaceName(profileId: string): string
  confirmDelete(message: string, detail: string): Promise<boolean>
  notify(text: string): void
  /** The page loads again because of what the user chose here. */
  reloads(wc: WebContents): void
}

/** The page on screen, as the store has it. */
export type ShownPage = { wc: WebContents; profileId: string; address: string }

/** A long host name keeps its end, which says whose it is. */
const shortHost = (host: string): string => (host.length > 50 ? `...${host.slice(-47)}` : host)

/** The cookies a host receives: its own, and those of a domain above it. */
async function cookiesOf(session: Session, host: string) {
  const all = await session.cookies.get({})
  return all.filter(({ domain = '' }) => domain.replace(/^\./, '') === host || (domain.startsWith('.') && host.endsWith(domain)))
}

/**
 * Not `reload`: on a page that came from a form, Chromium stops it at a "submit the form again" check.
 * The fragment goes, because a load of the same address with one only scrolls.
 */
function loadAgain(wc: WebContents, address: string): void {
  void wc.loadURL(address.replace(/#.*/s, '')).catch(() => undefined)
}

/**
 * What the button in the address field says and does. The state comes only from the page that
 * Chromium committed, never from the text of the address field or an address that still loads.
 */
export class SiteInfo {
  private readonly committed = new WeakMap<WebContents, string>()
  /** Pages on their way to another site. */
  private readonly leaving = new WeakSet<WebContents>()

  constructor(private readonly deps: SiteInfoDeps) {}

  watch(wc: WebContents): void {
    const heading = ({ url, isMainFrame, isSameDocument }: { url: string; isMainFrame: boolean; isSameDocument?: boolean }) => {
      const page = this.committed.get(wc)
      if (!isMainFrame || isSameDocument || page === undefined || siteOf(url) === siteOf(page)) return
      this.leaving.add(wc)
      this.deps.onChange()
    }
    wc.on('did-start-navigation', heading)
    wc.on('did-redirect-navigation', heading)
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (isMainFrame) this.committed.set(wc, url)
    })
    // A cancelled load or a download leaves the old page on screen.
    wc.on('did-stop-loading', () => {
      if (this.leaving.delete(wc)) this.deps.onChange()
    })
  }

  arrived(wc: WebContents, address: string): void {
    this.committed.set(wc, address)
    this.leaving.delete(wc)
    this.deps.onChange()
  }

  /** `address` is what the tab says it shows. When it names another site than the page, there is no answer. */
  connection(wc: WebContents, address: string): Connection | null {
    const page = this.committed.get(wc)
    if (page === undefined || this.leaving.has(wc) || siteOf(page) !== siteOf(address) || !URL.canParse(page)) return null
    const { protocol, hostname } = new URL(page)
    if (protocol === 'file:') return 'file'
    if (protocol === 'http:') return isLoopback(hostname) ? 'local' : 'insecure'
    if (protocol !== 'https:') return null
    return this.deps.untrusted(page) ? 'untrusted' : 'secure'
  }

  openMenu({ wc, profileId, address }: ShownPage, x: number, y: number): void {
    const connection = this.connection(wc, address)
    const permissions = this.deps.permissions(wc.session)
    if (!connection || !permissions) return
    const site = siteOf(address)
    const answers = permissions.answers(site)
    const items: Electron.MenuItemConstructorOptions[] = [
      { label: CONNECTION_TEXT[connection], enabled: false },
      { type: 'separator' }
    ]
    if (answers.length === 0) items.push({ label: 'No permissions asked', enabled: false })
    for (const [name, allowed] of answers) {
      const label = LABELS[name] ?? `${name.charAt(0).toUpperCase()}${name.slice(1)}`
      const set = (value: boolean | null) => {
        permissions.set(site, name, value)
        if (allowed && value !== true && LIVE.has(name)) this.reloadSite(wc.session, site)
      }
      // The screen is asked each time, so there is no yes to give here.
      const allow: Electron.MenuItemConstructorOptions[] =
        name === 'display-capture' ? [] : [{ label: 'Allow', type: 'radio', checked: allowed, click: () => set(true) }]
      items.push({
        label: `${label}: ${allowed ? 'Allowed' : 'Denied'}`,
        submenu: [
          ...allow,
          { label: 'Deny', type: 'radio', checked: !allowed, click: () => set(false) },
          { type: 'separator' },
          { label: 'Ask Again', click: () => set(null) }
        ]
      })
    }
    if (connection !== 'file') {
      const host = shortHost(new URL(address).hostname)
      items.push(
        { type: 'separator' },
        { label: `Delete cookies and data of ${host}...`, click: () => void this.deleteData(wc.session, profileId, address) }
      )
    }
    Menu.buildFromTemplate(items).popup({ window: this.deps.window(), x, y })
  }

  private reloadSite(session: Session, site: string): void {
    for (const wc of this.deps.userPages()) {
      const page = this.committed.get(wc)
      if (wc.session !== session || page === undefined) continue
      // A frame of the site can hold the camera inside a page of another one.
      if (siteOf(page) !== site && !wc.mainFrame.framesInSubtree.some((frame) => siteOf(frame.url) === site)) continue
      this.deps.reloads(wc)
      loadAgain(wc, page)
    }
  }

  /**
   * Removes the storage of the page's origin and every cookie its host receives. A cookie cannot be set on a
   * public suffix such as `.co.uk`, so a domain above the host is never wider than one owner.
   */
  private async deleteData(session: Session, profileId: string, address: string): Promise<void> {
    const { hostname, origin, port } = new URL(address)
    const host = shortHost(hostname)
    try {
      const shared = new Set((await cookiesOf(session, hostname)).flatMap(({ domain = '' }) => (domain.startsWith('.') && domain !== `.${hostname}` ? [domain.slice(1)] : [])))
      const wider = shared.size ? ` Some cookies belong to all of ${[...shared].join(' and ')}, so you can be signed out of other addresses there.` : ''
      const ports = port ? ` Cookies do not keep ports apart, so this removes them for every port of ${host}.` : ''
      const detail = `This removes the cookies that ${host} receives and the data it saved, in the space "${this.deps.spaceName(profileId)}" only.${ports}${wider} Sites in this space that asked for a name and password in a snowy card ask again.`
      if (!(await this.deps.confirmDelete(`Delete cookies and data of ${host}?`, detail))) return
      // Cookies are left out: Chromium does not limit them to the origin here.
      await session.clearStorageData({ origin, storages: ['filesystem', 'indexdb', 'localstorage', 'shadercache', 'serviceworkers', 'cachestorage'] })
      // Through this host, so a cookie of the same name that only a parent host receives stays.
      for (const { name, path } of await cookiesOf(session, hostname)) await session.cookies.remove(`https://${hostname}${path}`, name)
      await session.cookies.flushStore()
      // Chromium can only forget the HTTP sign-ins of a whole session.
      await session.clearAuthCache()
      // Every open page of the site, so none writes its data back from memory.
      this.reloadSite(session, siteOf(address))
    } catch (error) {
      this.deps.notify(`Could not delete the data: ${(error as Error).message}`)
    }
  }
}
