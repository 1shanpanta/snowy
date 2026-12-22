import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import type { WebContents } from 'electron'
import { clip } from '../../shared/clip'
import { TEXT_MAX } from '../../shared/tools'
import { plain } from '../plain'
import { outlineFromAx, type AxNode, type OutlineEntry } from './outline'
import { emitAgentEvent, isWatched } from './pointer'
import { HIDDEN_CONTROLS_SCRIPT, pageTextScript } from './seen'
import { siteFacts } from './sites'
import { ToolError } from './tool-error'

type Send = (method: string, params?: object) => Promise<any> // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Every write takes a `confirm` that runs right before the input, inside the CDP slot, and throws when the
 * write must not happen any more. A write can wait behind a card, a pause and other work on the tab.
 */
export type Confirm = (send: Send) => Promise<void>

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

/** A world of our own, so a page that replaces a function or a getter cannot change the answer. */
async function evaluateApart(send: Send, expression: string, returnByValue = true) {
  const { frameTree } = (await send('Page.getFrameTree')) as { frameTree: { frame: { id: string } } }
  const { executionContextId } = (await send('Page.createIsolatedWorld', {
    frameId: frameTree.frame.id,
    worldName: 'snowy'
  })) as { executionContextId: number }
  const out = await send('Runtime.evaluate', { contextId: executionContextId, expression, returnByValue })
  if (out.exceptionDetails) throw new Error('The script that reads the page failed')
  return out.result
}

/** The node ids of the controls a person cannot see. */
async function hiddenControls(send: Send): Promise<Set<number>> {
  const { objectId } = await evaluateApart(send, HIDDEN_CONTROLS_SCRIPT, false)
  const { result } = (await send('Runtime.getProperties', { objectId, ownProperties: true })) as {
    result: { value?: { objectId?: string } }[]
  }
  const nodes = await Promise.all(
    result.flatMap(({ value }) =>
      // The page can drop the element in between.
      value?.objectId ? [send('DOM.describeNode', { objectId: value.objectId }).catch(() => undefined)] : []
    )
  )
  return new Set(nodes.flatMap((out) => (out ? [out.node.backendNodeId as number] : [])))
}

/** A field a person cannot see is often the real one behind a styled copy, so it gets no mark. */
const MARKED = new Set(['button', 'link', 'heading', 'menuitem', 'tab'])

/** The outline, with DOM node ids for refs, and the document it is of. `mark` says which entries are hidden. */
export async function readOutline(wc: WebContents, mark = false): Promise<{ doc: string; entries: OutlineEntry[] }> {
  return withCdp(wc, async (send) => {
    // Before the tree: when the page changes in between, the entries belong to a document that is gone.
    const doc = await readDocument(send, wc)
    const tree = (await send('Accessibility.getFullAXTree')) as { nodes: AxNode[] }
    const entries = outlineFromAx(tree.nodes)
    if (!mark) return { doc, entries }
    const hidden = await hiddenControls(send)
    return {
      doc,
      entries: entries.map((entry) => (MARKED.has(entry.role) && hidden.has(entry.ref) ? { ...entry, hidden: true } : entry))
    }
  })
}

export async function pageText(
  wc: WebContents,
  offset = 0,
  limit = TEXT_MAX,
  onlyHidden = false
): Promise<{ total?: number; next?: number; text: string; hidden?: number }> {
  return withCdp(wc, async (send) => {
    // One unit more than the limit, so the cut here can see a split emoji.
    const out = await evaluateApart(send, pageTextScript(offset, limit + 1, onlyHidden))
    const { text, total, hidden } = out.value as { text: string; total: number; hidden: number }
    const page = clip(text, limit)
    const next = offset + page.length
    return { ...(next < total ? { total, next } : {}), text: page, ...(hidden ? { hidden } : {}) }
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
  return withCdp(wc, async (send) => String((await evaluateApart(send, SELECTION_JS)).value ?? ''))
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
  const outline = hide((await readOutline(wc)).entries)
  const outlineHash = createHash('sha1').update(JSON.stringify(outline)).digest('hex').slice(0, 8)
  return { url: wc.getURL(), title: wc.getTitle(), outlineHash }
}

/** A handle on the element behind a node id. The debugger refuses an id that is no longer in the page. */
export async function elementOf(send: Send, node: number): Promise<string> {
  try {
    const { object } = (await send('DOM.resolveNode', { backendNodeId: node })) as { object: { objectId: string } }
    return object.objectId
  } catch {
    throw new ToolError('That element is gone. Call read_page for fresh refs.')
  }
}

/** Runs a function with one element of the page as `this`, and gives back its result. */
export async function callOn(send: Send, objectId: string, functionDeclaration: string, args: number[] = []): Promise<unknown> {
  const out = await send('Runtime.callFunctionOn', {
    objectId,
    functionDeclaration,
    arguments: args.map((value) => ({ value })),
    returnByValue: true
  })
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

/**
 * Null when a press at x, y lands on this element, on something inside it or on its label. Otherwise it
 * describes what is there. It starts from the element's own root, so a closed shadow root works too.
 */
const COVER_AT = `function (x, y) {
  let hit = this.getRootNode().elementFromPoint(x, y)
  if (!hit) return 'the edge of the window'
  while (hit.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint(x, y)
    if (!inner || inner === hit) break
    hit = inner
  }
  for (let node = hit; node; node = node.assignedSlot || node.parentNode || node.host) {
    if (node === this || node.control === this) return null
  }
  const name = (hit.getAttribute('aria-label') || hit.innerText || hit.id || '').trim().slice(0, 200)
  return hit.localName + (name ? ' "' + name + '"' : '')
}`

const SCROLL_TO_MIDDLE = `function () { this.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }) }`

/** Throws, with nothing pressed, when the press would not land on the element. */
export async function clickRef(wc: WebContents, ref: number, who: string, confirm: Confirm): Promise<void> {
  await withCdp(wc, async (send) => {
    await send('DOM.enable')
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    const objectId = await elementOf(send, ref)
    const coverAt = ({ x, y }: { x: number; y: number }) => callOn(send, objectId, COVER_AT, [x, y])
    const center = () => boxCenter(send, ref).catch(() => null)
    await send('DOM.scrollIntoViewIfNeeded', { backendNodeId: ref }).catch(() => undefined)
    let point = await center()
    // An element behind a sticky header counts as in view, so the scroll above leaves it there.
    if (point && (await coverAt(point)) !== null) {
      await callOn(send, objectId, SCROLL_TO_MIDDLE)
      point = await center()
    }
    if (!point) throw new ToolError('That element is not visible, so nothing was clicked. Call read_page for fresh refs.')
    const { x, y } = point
    await showPointer(wc, point, who)
    await confirm(send)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    // Again, because the page can change while the pointer moves.
    await confirm(send)
    const cover = await coverAt(point)
    if (cover !== null) {
      const what = clip(plain(String(cover)), 80, '...')
      throw new ToolError(`Nothing was clicked, because something else is on top of that element: ${what}`)
    }
    emitAgentEvent(wc, { kind: 'click' })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  })
  await settle(wc)
}

/** What happened to a file given to an input: it took the file, or why it did not. */
export type UploadOutcome = 'attached' | 'not-a-file-input' | 'not-attached'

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
    const objectId = await elementOf(send, ref)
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
    const objectId = await elementOf(send, ref)
    await confirm(send)
    if ((await callOn(send, objectId, FOCUS_AND_SELECT)) !== true) return false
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
