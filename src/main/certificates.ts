import { BlockList } from 'node:net'
import { app, dialog, type BrowserWindow, type WebContents } from 'electron'

const PRIVATE = new BlockList()
for (const [net, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16]] as const) {
  PRIVATE.addSubnet(net, bits)
}
for (const [net, bits] of [['fc00::', 7], ['fe80::', 10]] as const) PRIVATE.addSubnet(net, bits, 'ipv6')

/** Traffic to these never leaves this machine. */
export const isLoopback = (host: string): boolean => /^(127(\.\d+){3}|\[::1\]|(.+\.)?localhost)$/.test(host)

/** A name or an address that no public certificate authority signs. */
const isLocal = (host: string): boolean =>
  host.startsWith('[') ? PRIVATE.check(host.slice(1, -1), 'ipv6') : /.\.(test|local)$/.test(host) || PRIVATE.check(host)

/** A trailing dot names the same host. */
const hostOf = (url: string): string => (URL.canParse(url) ? new URL(url).hostname.replace(/\.$/, '') : '')

export type CertificateDeps = {
  window(): BrowserWindow
  /** The tab that shows this page. */
  tabOf(wc: WebContents): { profileId: string; url: string } | undefined
  /** The page the user looks at now. */
  front(): WebContents | undefined
}

/**
 * Decides about a certificate that Chromium refuses, such as a self-signed one. The page in front of the user
 * asks once for each space, local host and certificate, and a yes lasts until quit. Every other page, such as
 * one an agent loads, gets only what the user allowed.
 * Returns whether an address opened this way, so snowy does not show it as secure.
 */
export function guardCertificates(deps: CertificateDeps): (address: string) => boolean {
  const allowed = new Set<string>()
  // Every host and port that got a yes. Chromium keeps the yes, and may not ask snowy again.
  const opened = new Set<string>()
  const serverOf = (address: string): string => (URL.canParse(address) ? new URL(address).host : '')
  let asking: { key: string; answer: Promise<boolean> } | null = null

  async function decide(wc: WebContents, url: string, fingerprint: string, isMainFrame: boolean): Promise<boolean> {
    const host = hostOf(url)
    const tab = deps.tabOf(wc)
    if (!tab) return false
    if (isLoopback(host)) {
      // A public page must not reach a server on this machine that only its certificate kept closed.
      const page = hostOf(tab.url)
      return isMainFrame || isLoopback(page) || isLocal(page)
    }
    if (!isLocal(host)) return false
    // With the certificate, so another machine that takes the name on another network is asked about again.
    const key = `${tab.profileId} ${host} ${fingerprint}`
    if (allowed.has(key)) return true
    if (!isMainFrame || deps.front() !== wc) return false
    // One question at a time, so a page cannot pile them up.
    if (asking) return asking.key === key && asking.answer
    const answer = dialog
      .showMessageBox(deps.window(), {
        type: 'warning',
        message: `Open ${host} with a certificate that is not trusted?`,
        detail: 'Do this only for your own server. It lasts for this space until you quit snowy.',
        buttons: ['Cancel', 'Open'],
        defaultId: 0,
        cancelId: 0
      })
      .then(({ response }) => {
        if (response === 1) allowed.add(key)
        return response === 1
      })
      .finally(() => (asking = null))
    asking = { key, answer }
    return answer
  }

  // Chromium keeps a yes only for one scheme and port, so a wss socket or an API on another port comes here too.
  app.on('certificate-error', (event, wc, url, _error, certificate, done, isMainFrame) => {
    event.preventDefault()
    decide(wc, url, certificate.fingerprint, isMainFrame).then(
      (yes) => {
        if (yes) opened.add(serverOf(url))
        done(yes)
      },
      () => done(false)
    )
  })
  return (address) => opened.has(serverOf(address))
}
