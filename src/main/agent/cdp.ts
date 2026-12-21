import { createHash } from 'node:crypto'
import type { WebContents } from 'electron'
import { outlineFromAx, type AxNode, type OutlineEntry } from './outline'

type Send = (method: string, params?: object) => Promise<any> // eslint-disable-line @typescript-eslint/no-explicit-any

const AGENT_VIEWPORT = { width: 1280, height: 800 }
const chains = new Map<number, Promise<unknown>>()
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Runs one CDP session at a time per tab and attaches only while it works.
 * A closed debugger port or an always-attached debugger would be visible to the page.
 */
export function withCdp<T>(wc: WebContents, fn: (send: Send) => Promise<T>): Promise<T> {
  const run = async () => {
    const debuggerApi = wc.debugger
    debuggerApi.attach('1.3')
    try {
      const send: Send = (method, params) => debuggerApi.sendCommand(method, params)
      // A parked agent tab can report a zero-size viewport, where no click can hit anything.
      // The override ends with this session when the debugger detaches.
      const size = await send('Runtime.evaluate', { expression: 'innerWidth', returnByValue: true })
      if (Number(size.result?.value) < 100) {
        await send('Emulation.setDeviceMetricsOverride', {
          width: AGENT_VIEWPORT.width,
          height: AGENT_VIEWPORT.height,
          deviceScaleFactor: 1,
          mobile: false
        })
      }
      return await fn(send)
    } finally {
      if (debuggerApi.isAttached()) debuggerApi.detach()
    }
  }
  const next = (chains.get(wc.id) ?? Promise.resolve()).then(run, run)
  chains.set(wc.id, next)
  void next.finally(() => {
    if (chains.get(wc.id) === next) chains.delete(wc.id)
  }).catch(() => undefined)
  return next
}

export async function readOutline(wc: WebContents): Promise<OutlineEntry[]> {
  return withCdp(wc, async (send) => {
    const tree = (await send('Accessibility.getFullAXTree')) as { nodes: AxNode[] }
    return outlineFromAx(tree.nodes)
  })
}

export async function pageText(wc: WebContents): Promise<string> {
  return withCdp(wc, async (send) => {
    const out = await send('Runtime.evaluate', {
      expression: '(document.body ? document.body.innerText : "").slice(0, 20000)',
      returnByValue: true
    })
    return String(out.result?.value ?? '')
  })
}

/** Loads a URL and waits for the load to stop, or 15 s. */
export async function navigateAndWait(wc: WebContents, url: string): Promise<void> {
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      wc.off('did-stop-loading', finish)
      resolve()
    }
    const timer = setTimeout(finish, 15_000)
    wc.on('did-stop-loading', finish)
    wc.loadURL(url).catch(() => undefined)
  })
}

async function settle(wc: WebContents): Promise<void> {
  await sleep(200)
  if (!wc.isLoading()) return
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      wc.off('did-stop-loading', finish)
      resolve()
    }
    const timer = setTimeout(finish, 5_000)
    wc.on('did-stop-loading', finish)
  })
}

/** What an agent needs to confirm an action landed: where the page is and whether its outline changed. */
export async function pageState(wc: WebContents): Promise<{ url: string; title: string; outlineHash: string }> {
  const outline = await readOutline(wc)
  const outlineHash = createHash('sha1').update(JSON.stringify(outline)).digest('hex').slice(0, 8)
  return { url: wc.getURL(), title: wc.getTitle(), outlineHash }
}

export async function clickRef(wc: WebContents, ref: number): Promise<void> {
  await withCdp(wc, async (send) => {
    await send('DOM.enable')
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await send('DOM.scrollIntoViewIfNeeded', { backendNodeId: ref })
    const { quads } = (await send('DOM.getContentQuads', { backendNodeId: ref })) as { quads: number[][] }
    const quad = quads[0]
    if (!quad || quad.length < 8) throw new Error('That element has no visible box')
    const x = (quad[0]! + quad[2]! + quad[4]! + quad[6]!) / 4
    const y = (quad[1]! + quad[3]! + quad[5]! + quad[7]!) / 4
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  })
  await settle(wc)
}

export async function typeRef(wc: WebContents, ref: number, text: string, submit: boolean): Promise<void> {
  await withCdp(wc, async (send) => {
    await send('DOM.enable')
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    const { object } = (await send('DOM.resolveNode', { backendNodeId: ref })) as { object: { objectId: string } }
    await send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: 'function(){this.focus(); if (typeof this.select === "function") this.select()}'
    })
    await send('Input.insertText', { text })
    if (submit) {
      const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...key })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
    }
  })
  await settle(wc)
}
