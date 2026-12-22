import type { WebContents } from 'electron'
import type { InspectState } from '../shared/types'
import { locate, targetLabel, type AxName, type DomNode } from './agent/selector'

/** What the user picked: where it is, a name for it, and the page size at that moment. */
export type Picked = {
  tabId: string
  url: string
  title: string
  selector?: string
  target: string
  viewport: { width: number; height: number }
}

const COLOR = { r: 143, g: 194, b: 255 }
const HIGHLIGHT = {
  showInfo: true,
  contentColor: { ...COLOR, a: 0.25 },
  paddingColor: { ...COLOR, a: 0.15 },
  borderColor: { ...COLOR, a: 0.9 },
  marginColor: { ...COLOR, a: 0.08 }
}

type Session = { phase: 'picking' | 'resolving'; wc: WebContents; tabId: string; release: () => void }
type Mode = Session | { phase: 'note'; picked: Picked }

/**
 * Inspect mode for one tab. Chromium's own Overlay domain draws the highlight and swallows the click,
 * so the page never sees the pointer and never runs our code. The debugger is attached only while
 * the user is picking. After the pick the element is described and the debugger detaches.
 */
export class Inspector {
  private mode: Mode | null = null

  constructor(
    private onChange: () => void,
    private onFail: (text: string) => void
  ) {}

  state(): InspectState {
    if (!this.mode) return { phase: 'off' }
    return this.mode.phase === 'note' ? { phase: 'note', target: this.mode.picked.target } : { phase: 'picking' }
  }

  /** The tab inspect mode belongs to, or null when it is off. */
  tabId(): string | null {
    if (!this.mode) return null
    return this.mode.phase === 'note' ? this.mode.picked.tabId : this.mode.tabId
  }

  picked(): Picked | null {
    return this.mode?.phase === 'note' ? this.mode.picked : null
  }

  /** Starts picking on a tab. Throws when the debugger cannot attach, for example while DevTools is open. */
  async start(wc: WebContents, tabId: string): Promise<void> {
    if (this.mode) return
    const dbg = wc.debugger
    dbg.attach('1.3')
    const onMessage = (_e: unknown, method: string, params: { backendNodeId?: number }) => {
      if (method === 'Overlay.inspectNodeRequested' && typeof params.backendNodeId === 'number') {
        void this.resolve(params.backendNodeId)
      }
    }
    const onKey = (_e: unknown, input: { type: string; key: string }) => {
      if (input.type === 'keyDown' && input.key === 'Escape') this.end()
    }
    const onGone = () => this.end()
    dbg.on('message', onMessage)
    dbg.on('detach', onGone)
    wc.on('before-input-event', onKey)
    wc.on('did-navigate', onGone)
    const release = () => {
      dbg.off('message', onMessage)
      dbg.off('detach', onGone)
      wc.off('before-input-event', onKey)
      wc.off('did-navigate', onGone)
      if (dbg.isAttached()) dbg.detach()
    }
    const session: Session = { phase: 'picking', wc, tabId, release }
    this.mode = session
    try {
      await dbg.sendCommand('DOM.enable')
      await dbg.sendCommand('Overlay.enable')
      await dbg.sendCommand('Overlay.setInspectMode', { mode: 'searchForNode', highlightConfig: HIGHLIGHT })
    } catch (error) {
      // The user may have ended inspect mode while this ran. Then the failed call is expected.
      if (this.mode !== session) return
      this.end()
      throw error
    }
    this.onChange()
  }

  /** Ends inspect mode from any phase. */
  end(): void {
    const mode = this.mode
    if (!mode) return
    this.mode = null
    if (mode.phase !== 'note') mode.release()
    this.onChange()
  }

  private async resolve(backendNodeId: number): Promise<void> {
    const mode = this.mode
    if (mode?.phase !== 'picking') return
    mode.phase = 'resolving'
    const send = (method: string, params?: object) => mode.wc.debugger.sendCommand(method, params)
    try {
      await send('Overlay.setInspectMode', { mode: 'none', highlightConfig: {} })
      const { root } = (await send('DOM.getDocument', { depth: -1 })) as { root: DomNode }
      const found = locate(root, backendNodeId)
      const ax = (await send('Accessibility.getPartialAXTree', { backendNodeId, fetchRelatives: false })) as {
        nodes: AxName[]
      }
      const metrics = (await send('Page.getLayoutMetrics')) as {
        cssVisualViewport: { clientWidth: number; clientHeight: number }
      }
      const { clientWidth: width, clientHeight: height } = metrics.cssVisualViewport
      const picked: Picked = {
        tabId: mode.tabId,
        url: mode.wc.getURL(),
        title: mode.wc.getTitle(),
        target: targetLabel(found?.tag ?? 'element', ax.nodes[0]),
        viewport: { width, height },
        ...(found ? { selector: found.selector } : {})
      }
      if (this.mode !== mode) return
      mode.release()
      this.mode = { phase: 'note', picked }
      this.onChange()
    } catch (error) {
      // The user may have ended inspect mode while this ran. Then the failed call is expected.
      if (this.mode !== mode) return
      console.error('could not read the picked element', error)
      this.end()
      this.onFail('Could not read that element')
    }
  }
}
