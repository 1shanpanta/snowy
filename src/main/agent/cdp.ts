import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import type { WebContents } from 'electron'
import { clip } from '../../shared/clip'
import { TEXT_MAX } from '../../shared/tools'
import { withoutLogin } from '../../shared/url'
import { stopPicker } from '../page-tools'
import { plain } from '../plain'
import { outlineFromAx, type AxNode, type OutlineEntry } from './outline'
import { emitAgentEvent, isWatched } from './pointer'
import { IS_SECRET_JS, inIsolatedWorld, paintBoxes, secretRefs, watchSecretBoxes, type Box } from './secret-fields'
import { HIDDEN_CONTROLS_SCRIPT, pageTextScript } from './seen'
import { siteFacts } from './sites'
import { ToolError } from './tool-error'

export type Send = (method: string, params?: object, sessionId?: string) => Promise<any> // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Every write takes a `confirm` that runs right before the input, inside the CDP slot, and throws when the
 * write must not happen any more. A write can wait behind a card, a pause and other work on the tab.
 */
export type Confirm = (send: Send) => Promise<void>

const chains = new Map<number, Promise<unknown>>()
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const COMMAND_TIMEOUT_MS = 30_000
/** Input is answered only after the page handled it, and a confirm() box of the page waits for the user. */
const INPUT_TIMEOUT_MS = 5 * 60_000

/**
 * A page in an endless loop answers no command. The call would hold the tab's CDP slot for good, and an
 * attached debugger keeps Chromium from saying that the page hangs.
 */
function answered(method: string, command: Promise<unknown>): Promise<unknown> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise((_resolve, reject) => {
    const message =
      'The page does not answer: it hangs, or it shows a box. The action may already have happened. Read the page before you try again.'
    const ms = method.startsWith('Input.') ? INPUT_TIMEOUT_MS : COMMAND_TIMEOUT_MS
    timer = setTimeout(() => reject(new ToolError(message)), ms)
  })
  return Promise.race([command, late]).finally(() => clearTimeout(timer))
}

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
      const send: Send = (method, params, sessionId) =>
        answered(method, debuggerApi.sendCommand(method, params, sessionId))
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

/** Runs a script in the main frame, apart from the page. */
async function evaluateApart(send: Send, expression: string, returnByValue = true) {
  const { frameTree } = (await send('Page.getFrameTree')) as { frameTree: { frame: { id: string } } }
  return inIsolatedWorld(send, frameTree.frame.id, expression, returnByValue)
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
    // After the tree, so a field that is in it is found.
    const secret = await secretRefs(send)
    const entries = outlineFromAx(tree.nodes).map((entry) =>
      secret.has(entry.ref) && entry.value ? { ...entry, value: '[filled]' } : entry
    )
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
  ${IS_SECRET_JS}
  let field = document.activeElement
  while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement
  return isSecret(field) ? '' : String(getSelection())
})()`

/** The text the user has selected in the page, empty when nothing is. A secret field never counts. */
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

const SHOT_TIMEOUT_MS = 10_000

/** A capture that never ends would hold the CDP slot, and with it every later call on the tab. */
const noPicture = () =>
  sleep(SHOT_TIMEOUT_MS).then(() => {
    throw new ToolError('The page gave no picture in 10 seconds. Try again.')
  })

const SHOT_TRIES = 3

const notVisible = () => new ToolError('That element is not visible, so there is no picture of it.')

type Viewport = { offsetX: number; offsetY: number; pageX: number; pageY: number; clientWidth: number; clientHeight: number }
type Area = { left: number; top: number; width: number; height: number; cut?: boolean }

/** The part of an element that is on screen, in CSS pixels of the layout viewport, as the secret boxes are. */
async function areaOnScreen(send: Send, node: number, view: Viewport): Promise<Area> {
  const reply = await send('DOM.getContentQuads', { backendNodeId: node }).catch(() => null)
  const quads = (reply?.quads ?? []) as number[][]
  // With no quads these are infinite, and nothing is on screen.
  const xs = quads.flatMap((quad) => quad.filter((_, i) => i % 2 === 0))
  const ys = quads.flatMap((quad) => quad.filter((_, i) => i % 2 === 1))
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const { offsetX, offsetY } = view
  const [right, bottom] = [offsetX + view.clientWidth, offsetY + view.clientHeight]
  if (Math.min(x1, right) - Math.max(x0, offsetX) < 1 || Math.min(y1, bottom) - Math.max(y0, offsetY) < 1) {
    throw notVisible()
  }
  const left = Math.max(Math.floor(x0), offsetX)
  const top = Math.max(Math.floor(y0), offsetY)
  return {
    left,
    top,
    width: Math.min(Math.ceil(x1), right) - left,
    height: Math.min(Math.ceil(y1), bottom) - top,
    cut: x0 < offsetX - 1 || y0 < offsetY - 1 || x1 > right + 1 || y1 > bottom + 1
  }
}

/** One JPEG of the page or of one area of it, with the secret fields black. The page is never changed. */
async function capture(
  send: Send,
  wc: WebContents,
  scan: () => Promise<Box[]>,
  quality: number,
  scale: number,
  area?: (view: Viewport) => Promise<Area>
): Promise<{ data: string; width: number; height: number; cut?: true }> {
  const viewport = async () => (await send('Page.getLayoutMetrics')) as {
    visualViewport: { clientWidth: number }
    cssVisualViewport: Viewport
  }
  for (let tries = 0; tries < SHOT_TRIES; tries++) {
    const view = await viewport()
    const { pageX, pageY, offsetX, offsetY, clientWidth, clientHeight } = view.cssVisualViewport
    // Chromium captures screen pixels, so a retina screen gives a picture twice the reported size.
    const zoom = wc.getZoomFactor()
    const density = view.visualViewport.clientWidth / (clientWidth * zoom)
    const before = await scan()
    const part = await area?.(view.cssVisualViewport)
    const shown = part ?? { left: offsetX, top: offsetY, width: clientWidth, height: clientHeight }
    const { width, height } = shown
    // The clip counts from the top of the document, so the scroll of the page is added.
    const x = pageX - offsetX + shown.left
    const y = pageY - offsetY + shown.top
    const picture = send('Page.captureScreenshot', {
      format: 'jpeg',
      quality,
      fromSurface: true,
      // The clip does not count the zoom of the tab, but the metrics do.
      clip: { x: x * zoom, y: y * zoom, width: width * zoom, height: height * zoom, scale: scale / density / zoom }
    }) as Promise<{ data: string }>
    const { data } = await Promise.race([picture, noPicture()])
    const after = await scan()
    const size = { width: Math.round(width * scale), height: Math.round(height * scale), ...(part?.cut ? { cut: true as const } : {}) }
    if (!before.length && !after.length) return { data, ...size }
    // A field that moved while the picture was taken could be outside its box.
    const now = [after, await viewport(), await area?.(view.cssVisualViewport)]
    if (JSON.stringify([before, view, part]) !== JSON.stringify(now)) continue
    return { data: paintBoxes(data, before, shown, quality), ...size }
  }
  throw new ToolError('The page keeps moving, so no screenshot was taken. Try again.')
}

/** One element for a picture: a node id from a ref, or a CSS selector in the main document. */
export type ShotTarget = ({ node: number } | { selector: string }) & { confirm: Confirm }

/** A selector the browser refuses and one with no match look the same as a hidden element. */
async function nodeOf(send: Send, selector: string): Promise<number> {
  const found = async () => {
    const { root } = await send('DOM.getDocument', { depth: 0 })
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector })
    // A nodeId is not a backend node id.
    return nodeId ? ((await send('DOM.describeNode', { nodeId })).node.backendNodeId as number) : null
  }
  const node = await found().catch(() => null)
  if (node === null) throw notVisible()
  return node
}

/** A taller element starts at the top, or its middle would be all the picture shows. */
const SCROLL_FOR_PICTURE = `function (height) {
  this.scrollIntoView({ block: this.getBoundingClientRect().height > height ? 'start' : 'center', inline: 'nearest', behavior: 'instant' })
}`

/** Scrolls to the element, also when it is in view, so two pictures of it match. */
async function bringOnScreen(send: Send, target: ShotTarget): Promise<(view: Viewport) => Promise<Area>> {
  await target.confirm(send)
  const node = 'node' in target ? target.node : await nodeOf(send, target.selector)
  const objectId = await elementOf(send, node)
  const { cssVisualViewport } = await send('Page.getLayoutMetrics')
  // The height of the window, because innerHeight is that of the frame.
  await callOn(send, objectId, SCROLL_FOR_PICTURE, [cssVisualViewport.clientHeight])
  // A page can load or fade things in when they come on screen.
  await sleep(200)
  await target.confirm(send)
  return (view) => areaOnScreen(send, node, view)
}

/**
 * A JPEG of the page as the agent's viewport sees it, or of one element, shrunk until it fits one socket line.
 * `keepDrawing` makes the window draw until the function it returns runs.
 */
export async function screenshotPage(
  wc: WebContents,
  keepDrawing: () => () => void,
  target?: ShotTarget
): Promise<{ image: string; width: number; height: number; cut?: true }> {
  return withCdp(wc, async (send) => {
    if (target) await send('DOM.enable')
    const secrets = watchSecretBoxes(wc, send)
    const stopDrawing = keepDrawing()
    try {
      const area = target && (await bringOnScreen(send, target))
      for (const { quality, scale } of SHOT_STEPS) {
        const { data, ...size } = await capture(send, wc, secrets.scan, quality, scale, area)
        if (data.length <= MAX_IMAGE_BASE64) return { image: data, ...size }
      }
      throw new Error('The screenshot is too large to send')
    } catch (error) {
      // An error can tell what is on a page that came in between, so the confirm speaks first.
      await target?.confirm(send)
      throw error
    } finally {
      secrets.stop()
      stopDrawing()
    }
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
  let failure = ''
  const loaded = wc.loadURL(url).catch((error: { code?: string }) => void (failure = error.code ?? ''))
  await stopped
  // The load is told that it failed right after the page is told that it stopped.
  await Promise.race([loaded, sleep(0)])
  if (failure.startsWith('ERR_CERT')) {
    throw new ToolError(
      'The page did not load, because its certificate is not trusted. For a .test, .local or private network host, ask the user to open the page themselves in this space and allow it.'
    )
  }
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
  return { url: withoutLogin(wc.getURL()), title: wc.getTitle(), outlineHash }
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
    await stopPicker(wc).catch(() => {
      throw new ToolError('Nothing was clicked. The developer tools are open on this tab, and snowy could not check its element picker.')
    })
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
