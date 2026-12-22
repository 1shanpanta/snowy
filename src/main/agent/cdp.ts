import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import type { WebContents } from 'electron'
import { clip } from '../../shared/clip'
import { outlineFromAx, type AxNode, type OutlineEntry } from './outline'
import { emitAgentEvent, isWatched } from './pointer'
import { siteFacts } from './sites'

type Send = (method: string, params?: object) => Promise<any> // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Every write takes a `confirm` that runs right before the input, inside the CDP slot, and throws when the
 * write must not happen any more. A write can wait behind a card, a pause and other work on the tab.
 */
export type Confirm = (send: Send) => Promise<void>

const TEXT_MAX = 20_000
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
    emitAgentEvent(wc, { kind: 'busy', on: true })
    try {
      const send: Send = (method, params) => debuggerApi.sendCommand(method, params)
      return await fn(send)
    } finally {
      if (debuggerApi.isAttached()) debuggerApi.detach()
      emitAgentEvent(wc, { kind: 'busy', on: false })
    }
  }
  const next = (chains.get(wc.id) ?? Promise.resolve()).then(run, run)
  chains.set(wc.id, next)
  void next.finally(() => {
    if (chains.get(wc.id) === next) chains.delete(wc.id)
  }).catch(() => undefined)
  return next
}

/** Which document the tab shows, and on which site. A load or a move to another site changes it. */
export async function readDocument(send: Send, wc: WebContents): Promise<string> {
  const { frameTree } = (await send('Page.getFrameTree')) as { frameTree: { frame: { loaderId: string } } }
  return `${frameTree.frame.loaderId} ${siteFacts(wc.getURL()).host}`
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
      // One unit more than the limit, so the cut here can see a split emoji.
      expression: `(document.body ? document.body.innerText : "").slice(0, ${TEXT_MAX + 1})`,
      returnByValue: true
    })
    return clip(String(out.result?.value ?? ''), TEXT_MAX)
  })
}

/** Runs in an isolated world, so a page that replaces getSelection cannot change the answer. */
const SELECTION_JS = `(() => {
  const field = document.activeElement
  if (field instanceof HTMLInputElement && field.type === 'password') return ''
  return String(getSelection())
})()`

/** The text the user has selected in the page, empty when nothing is. A password field never counts. */
export async function selectedText(wc: WebContents): Promise<string> {
  return withCdp(wc, async (send) => {
    const { frameTree } = (await send('Page.getFrameTree')) as { frameTree: { frame: { id: string } } }
    const { executionContextId } = (await send('Page.createIsolatedWorld', {
      frameId: frameTree.frame.id,
      worldName: 'snowy'
    })) as { executionContextId: number }
    const out = await send('Runtime.evaluate', {
      contextId: executionContextId,
      expression: SELECTION_JS,
      returnByValue: true
    })
    return String(out.result?.value ?? '')
  })
}

/** A socket line may be 1 MB, and base64 is a third larger than the bytes. */
export const MAX_IMAGE_BASE64 = 700_000
export const SHOT_STEPS = [
  { quality: 70, scale: 1 },
  { quality: 50, scale: 0.6 },
  { quality: 40, scale: 0.4 }
]

/** A JPEG of the page as the agent's viewport sees it, shrunk until it fits one socket line. */
export async function screenshotPage(wc: WebContents): Promise<{ image: string; width: number; height: number }> {
  return withCdp(wc, async (send) => {
    const metrics = (await send('Page.getLayoutMetrics')) as {
      visualViewport: { clientWidth: number }
      cssVisualViewport: { pageX: number; pageY: number; clientWidth: number; clientHeight: number }
    }
    // The clip counts from the top of the document, so it starts where the page is scrolled to.
    const { pageX: x, pageY: y, clientWidth: width, clientHeight: height } = metrics.cssVisualViewport
    // Chromium captures screen pixels, so a retina screen gives a picture twice the reported size.
    const density = metrics.visualViewport.clientWidth / (width * wc.getZoomFactor())
    for (const { quality, scale } of SHOT_STEPS) {
      const shot = (await send('Page.captureScreenshot', {
        format: 'jpeg',
        quality,
        fromSurface: true,
        clip: { x, y, width, height, scale: scale / density }
      })) as { data: string }
      if (shot.data.length <= MAX_IMAGE_BASE64) {
        return { image: shot.data, width: Math.round(width * scale), height: Math.round(height * scale) }
      }
    }
    throw new Error('The screenshot is too large to send')
  })
}

/** Resolves when the load stops, or after `ms`. It listens from the call on, not from the first await. */
function loadStopped(wc: WebContents, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      wc.off('did-stop-loading', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    wc.on('did-stop-loading', finish)
  })
}

/** Loads a URL and waits for the load to stop, or 15 s. */
export async function navigateAndWait(wc: WebContents, url: string): Promise<void> {
  const stopped = loadStopped(wc, 15_000)
  wc.loadURL(url).catch(() => undefined)
  await stopped
}

async function settle(wc: WebContents): Promise<void> {
  await sleep(200)
  if (wc.isLoading()) await loadStopped(wc, 5_000)
}

/**
 * What an agent needs to confirm an action landed: where the page is and whether its outline changed.
 * `hide` takes secrets out first, so the hash cannot be used to guess one.
 */
export async function pageState(
  wc: WebContents,
  hide: (outline: OutlineEntry[]) => OutlineEntry[]
): Promise<{ url: string; title: string; outlineHash: string }> {
  const outline = hide(await readOutline(wc))
  const outlineHash = createHash('sha1').update(JSON.stringify(outline)).digest('hex').slice(0, 8)
  return { url: wc.getURL(), title: wc.getTitle(), outlineHash }
}

/** Runs a function with one element of the page as `this`, and gives back its result. */
export async function callOn(send: Send, objectId: string, functionDeclaration: string): Promise<unknown> {
  const out = await send('Runtime.callFunctionOn', { objectId, functionDeclaration, returnByValue: true })
  return out.result?.value
}

const CURSOR_GLIDE_MS = 260

/** The middle of an element's first box, in page pixels, or null when it has none. */
async function boxCenter(send: Send, ref: number): Promise<{ x: number; y: number } | null> {
  const { quads } = (await send('DOM.getContentQuads', { backendNodeId: ref })) as { quads: number[][] }
  const quad = quads[0]
  if (!quad || quad.length < 8) return null
  return { x: (quad[0]! + quad[2]! + quad[4]! + quad[6]!) / 4, y: (quad[1]! + quad[3]! + quad[5]! + quad[7]!) / 4 }
}

/** Moves the visible pointer, and waits for it to arrive only when the user is watching. */
async function showPointer(wc: WebContents, at: { x: number; y: number }, who: string): Promise<void> {
  emitAgentEvent(wc, { kind: 'move', ...at, who })
  if (isWatched(wc)) await sleep(CURSOR_GLIDE_MS)
}

export async function clickRef(wc: WebContents, ref: number, who: string, confirm: Confirm): Promise<void> {
  await withCdp(wc, async (send) => {
    await send('DOM.enable')
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await send('DOM.scrollIntoViewIfNeeded', { backendNodeId: ref })
    const point = await boxCenter(send, ref)
    if (!point) throw new Error('That element has no visible box')
    const { x, y } = point
    await showPointer(wc, point, who)
    await confirm(send)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    // Again, because the page can change while the pointer moves.
    await confirm(send)
    emitAgentEvent(wc, { kind: 'click' })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  })
  await settle(wc)
}

/** What happened to a file given to an input: it took the file, or why it did not. */
export type UploadOutcome = 'attached' | 'gone' | 'not-a-file-input' | 'not-attached'

/**
 * Sets a file on a file input by ref, with no picker. The debugger sets it on the node itself, so an
 * input the page hides works too. The input is read back, so a page that dropped the file is noticed.
 */
export async function uploadFile(
  wc: WebContents,
  ref: number,
  path: string,
  who: string,
  confirm: Confirm
): Promise<UploadOutcome> {
  const outcome = await withCdp(wc, async (send): Promise<UploadOutcome> => {
    await send('DOM.enable')
    let objectId: string
    try {
      const { object } = (await send('DOM.resolveNode', { backendNodeId: ref })) as { object: { objectId: string } }
      objectId = object.objectId
    } catch {
      // The debugger refuses a node id that no longer exists in the page.
      return 'gone'
    }
    const isFileInput = 'function(){return this instanceof HTMLInputElement && this.type === "file"}'
    if ((await callOn(send, objectId, isFileInput)) !== true) return 'not-a-file-input'
    // A hidden input has no box, and the pointer only decorates the action.
    const point = await boxCenter(send, ref).catch(() => null)
    if (point) await showPointer(wc, point, who)
    await confirm(send)
    await send('DOM.setFileInputFiles', { files: [path], backendNodeId: ref })
    const fileNames = 'function(){return Array.from(this.files, (file) => file.name)}'
    const names = (await callOn(send, objectId, fileNames)) as string[] | undefined
    return names?.includes(basename(path)) ? 'attached' : 'not-attached'
  })
  await settle(wc)
  return outcome
}

/**
 * The user's own upload, from the files panel: a file on the first input the selector finds, with no picker.
 * False when there is none, or when `allowed` says no right before the write.
 */
export async function setFileOnSelector(wc: WebContents, selector: string, path: string, allowed: () => boolean): Promise<boolean> {
  return withCdp(wc, async (send) => {
    const { root } = (await send('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } }
    const { nodeId } = (await send('DOM.querySelector', { nodeId: root.nodeId, selector })) as { nodeId: number }
    if (!nodeId || !allowed()) return false
    await send('DOM.setFileInputFiles', { files: [path], nodeId })
    return true
  })
}

/** Selects what the field holds, so the new text replaces it. False when the element takes no focus. */
const FOCUS_AND_SELECT = `function () {
  this.focus()
  if (!this.matches(':focus')) return false
  if (typeof this.select === 'function') this.select()
  else if (this.isContentEditable) getSelection().selectAllChildren(this)
  return true
}`

/** False, with nothing typed, when the element takes no focus: the text would land in another field. */
export async function typeRef(
  wc: WebContents,
  ref: number,
  text: string,
  submit: boolean,
  who: string,
  confirm: Confirm
): Promise<boolean> {
  const typed = await withCdp(wc, async (send) => {
    await send('DOM.enable')
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    // Only the pointer needs the box, so a field without one still gets its text.
    await send('DOM.scrollIntoViewIfNeeded', { backendNodeId: ref }).catch(() => undefined)
    const point = await boxCenter(send, ref).catch(() => null)
    if (point) await showPointer(wc, point, who)
    const { object } = (await send('DOM.resolveNode', { backendNodeId: ref })) as { object: { objectId: string } }
    await confirm(send)
    if ((await callOn(send, object.objectId, FOCUS_AND_SELECT)) !== true) return false
    emitAgentEvent(wc, { kind: 'type' })
    await send('Input.insertText', { text })
    if (submit) {
      const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...key })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
    }
    return true
  })
  await settle(wc)
  return typed
}
