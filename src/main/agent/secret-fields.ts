import { nativeImage, type WebContents } from 'electron'
import type { Send } from './cdp'

/** Page code, so a test of a secret field is the same everywhere. The attribute, because the property drops a list it cannot parse. */
export const IS_SECRET_JS = `const isSecret = (field) => field instanceof HTMLInputElement && (field.type === 'password' ||
  (field.getAttribute('autocomplete') || '').toLowerCase().split(/\\s+/).some((token) =>
    ['current-password', 'new-password', 'one-time-code', 'cc-number', 'cc-csc', 'cc-exp', 'cc-exp-month', 'cc-exp-year'].includes(token)))`

const FIELDS_JS = `${IS_SECRET_JS}
const fields = (root) => Array.from(root.querySelectorAll('*')).flatMap((element) =>
  [...(isSecret(element) ? [element] : []), ...(element.shadowRoot ? fields(element.shadowRoot) : [])])`

const ELEMENTS_JS = `(() => {
  ${FIELDS_JS}
  return fields(document)
})()`

const BOXES_JS = `(() => {
  ${FIELDS_JS}
  return fields(document)
    .filter((field) => field.value && field.checkVisibility({ visibilityProperty: true }))
    .map((field) => field.getBoundingClientRect())
    .filter((box) => box.width && box.height)
    .map((box) => [box.x, box.y, box.width, box.height])
})()`

/** x, y, width and height in CSS pixels of the top viewport. */
export type Box = [number, number, number, number]

type FrameTree = { frame: { id: string }; childFrames?: FrameTree[] }

const framesBelow = (tree: FrameTree): string[] =>
  (tree.childFrames ?? []).flatMap((child) => [child.frame.id, ...framesBelow(child)])

/** Runs in an isolated world, so the page cannot change the answer. */
export async function inIsolatedWorld(send: Send, frameId: string, expression: string, returnByValue: boolean) {
  const { executionContextId } = await send('Page.createIsolatedWorld', { frameId, worldName: 'snowy' })
  const out = await send('Runtime.evaluate', { contextId: executionContextId, expression, returnByValue })
  if (out.exceptionDetails) throw new Error('Could not look for secret fields in the page')
  return out.result as { value?: unknown; objectId?: string }
}

/** The DOM node ids of the secret fields of the main frame, which is all the outline covers. */
export async function secretRefs(send: Send): Promise<Set<number>> {
  const { frameTree } = await send('Page.getFrameTree')
  const { objectId } = await inIsolatedWorld(send, frameTree.frame.id, ELEMENTS_JS, false)
  const { result } = await send('Runtime.getProperties', { objectId, ownProperties: true })
  const elements = (result as { name: string; value?: { objectId?: string } }[]).filter((p) => /^\d+$/.test(p.name))
  const nodes = await Promise.all(elements.map((p) => send('DOM.describeNode', { objectId: p.value?.objectId })))
  return new Set(nodes.map(({ node }) => node.backendNodeId as number))
}

/**
 * Finds the filled secret fields of every frame. A frame of another site is a target of its own, which the
 * debugger attaches to only while this listens.
 */
export function watchSecretBoxes(wc: WebContents, send: Send): { scan: () => Promise<Box[]>; stop: () => void } {
  const targets: { parent: string; session: string; frameId: string }[] = []
  const onMessage = (
    _event: unknown,
    method: string,
    params: { sessionId: string; targetInfo: { type: string; targetId: string } },
    parent: string
  ) => {
    if (method !== 'Target.attachedToTarget' || params.targetInfo.type !== 'iframe') return
    targets.push({ parent: parent ?? '', session: params.sessionId, frameId: params.targetInfo.targetId })
  }
  wc.debugger.on('message', onMessage)

  const scanTarget = async (session: string, left: number, top: number, boxes: Box[]): Promise<void> => {
    const to: Send = (method, params) => send(method, params, session || undefined)
    await to('Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true,
      filter: [{ type: 'iframe' }]
    })
    const { frameTree } = (await to('Page.getFrameTree')) as { frameTree: FrameTree }
    const cornerOf = async (frameId: string): Promise<[number, number]> => {
      const { backendNodeId } = await to('DOM.getFrameOwner', { frameId })
      const { model } = await to('DOM.getBoxModel', { backendNodeId })
      return [left + model.content[0], top + model.content[1]]
    }
    const read = async (frameId: string, x: number, y: number) => {
      const found = (await inIsolatedWorld(to, frameId, BOXES_JS, true)).value as Box[]
      boxes.push(...found.map(([bx, by, width, height]): Box => [x + bx, y + by, width, height]))
    }
    await read(frameTree.frame.id, left, top)
    // A frame can go away in the middle, and then it is not in the picture either.
    const gone = () => undefined
    for (const frameId of framesBelow(frameTree)) {
      await cornerOf(frameId).then(([x, y]) => read(frameId, x, y)).catch(gone)
    }
    for (const child of targets.filter((target) => target.parent === session)) {
      await cornerOf(child.frameId).then(([x, y]) => scanTarget(child.session, x, y, boxes)).catch(gone)
    }
  }

  return {
    scan: async () => {
      const boxes: Box[] = []
      await scanTarget('', 0, 0, boxes)
      return boxes
    },
    stop: () => void wc.debugger.off('message', onMessage)
  }
}

/** A JPEG with a black box over each field. `view` is the part of the page the picture shows, in CSS pixels. */
export function paintBoxes(
  jpeg: string,
  boxes: Box[],
  view: { left: number; top: number; width: number; height: number },
  quality: number
): string {
  const image = nativeImage.createFromBuffer(Buffer.from(jpeg, 'base64'))
  const size = image.getSize()
  const bitmap = image.toBitmap()
  const across = size.width / view.width
  const down = size.height / view.height
  const within = (value: number, max: number) => Math.min(Math.max(value, 0), max)
  for (const [x, y, width, height] of boxes) {
    const from = within(Math.floor((x - view.left) * across), size.width)
    const to = within(Math.ceil((x - view.left + width) * across), size.width)
    const end = within(Math.ceil((y - view.top + height) * down), size.height)
    for (let row = within(Math.floor((y - view.top) * down), size.height); row < end; row++) {
      bitmap.fill(Buffer.from([0, 0, 0, 255]), (row * size.width + from) * 4, (row * size.width + to) * 4)
    }
  }
  return nativeImage.createFromBitmap(bitmap, size).toJPEG(quality).toString('base64')
}
