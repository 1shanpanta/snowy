import { PLATFORM_NAME, type DeviceFrame, type DeviceList } from '../shared/devices'

export type DevicesView = {
  list: DeviceList | null
  selected: string | null
  /** The last error text from a boot, a shutdown, an input or the frame loop. */
  notice: string | null
}

export type LiveFrame = { frame: DeviceFrame; url: string }

const REFRESH_MS = 2_000
/** An older picture may still be on screen for a moment, so its URL is freed two frames later. */
const KEPT_URLS = 2
const LIST_ERROR = 'Could not read the device list.'

let view: DevicesView = { list: null, selected: null, notice: null }
let live: LiveFrame | null = null
const viewListeners = new Set<() => void>()
const frameListeners = new Set<() => void>()
const retired: string[] = []
let release: (() => void) | null = null
/** What main was last told to stream: the selected device and whether it was booted. */
let synced = ''
/** The last error from a watch or the frame loop. The next good watch or frame takes it back. */
let streamError: string | null = null

const notify = (listeners: Set<() => void>) => listeners.forEach((listener) => listener())

function setView(patch: Partial<DevicesView>): void {
  view = { ...view, ...patch }
  notify(viewListeners)
}

/** Takes a notice back, unless a newer one replaced it. */
function clearNotice(message: string | null): void {
  if (message !== null && view.notice === message) setView({ notice: null })
}

function setStreamError(message: string): void {
  streamError = message
  setView({ notice: message })
}

function setFrame(next: LiveFrame | null): void {
  if (live) retired.push(live.url)
  while (retired.length > (next ? KEPT_URLS : 0)) URL.revokeObjectURL(retired.shift() ?? '')
  live = next
  notify(frameListeners)
}

/** Tells main which device to stream. It streams only a booted device, so a state change asks again. */
function syncWatch(): void {
  const device = view.list?.devices.find((d) => d.id === view.selected)
  const key = device ? `${device.id}|${device.state === 'booted'}` : ''
  if (key === synced) return
  synced = key
  setFrame(null)
  void window.snowyDevices.watch(device?.id ?? null).then((error) => {
    if (!error) return clearNotice(streamError)
    // Forgotten, so the next refresh asks again.
    if (synced === key) synced = ''
    setStreamError(error)
  })
}

/** One run of the panel, from the first subscriber to the last. A late answer from an older run is dropped. */
type Run = { open: boolean }
let current: Run = { open: false }

async function refresh(run: Run): Promise<void> {
  const list = await window.snowyDevices.list()
  if (!run.open) return
  const open = view.list?.devices.find((d) => d.id === view.selected)
  // The open device stays while its platform cannot be read: a failed read says nothing about it.
  const unread = open && list.problems.some((problem) => problem.startsWith(`${PLATFORM_NAME[open.platform]}:`))
  const devices = unread && !list.devices.some((d) => d.id === open.id) ? [...list.devices, open] : list.devices
  const selected = devices.some((d) => d.id === view.selected) ? view.selected : null
  setView({ list: { ...list, devices }, selected })
  clearNotice(LIST_ERROR)
  syncWatch()
}

/** Runs while the panel is open: lists devices one refresh after the other, and takes frames from main. */
function start(): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const run: Run = { open: true }
  current = run
  const loop = async () => {
    await refresh(run).catch(() => run.open && setView({ notice: LIST_ERROR }))
    if (run.open) timer = setTimeout(() => void loop(), REFRESH_MS)
  }
  void loop()
  const offFrame = window.snowyDevices.onFrame((frame) => {
    if (frame.id !== view.selected) return
    const url = URL.createObjectURL(new Blob([frame.data as BlobPart], { type: frame.mime }))
    setFrame({ frame, url })
    clearNotice(streamError)
  })
  const offFailure = window.snowyDevices.onFailure((failure) => {
    if (failure.id === view.selected) setStreamError(failure.message)
  })
  release = () => {
    run.open = false
    clearTimeout(timer)
    offFrame()
    offFailure()
    void window.snowyDevices.watch(null)
    synced = ''
    setFrame(null)
  }
}

function retain(listeners: Set<() => void>, listener: () => void): () => void {
  if (viewListeners.size + frameListeners.size === 0) start()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (viewListeners.size + frameListeners.size === 0) release?.()
  }
}

export const subscribeView = (listener: () => void) => retain(viewListeners, listener)
export const subscribeFrame = (listener: () => void) => retain(frameListeners, listener)
export const getView = (): DevicesView => view
export const getFrame = (): LiveFrame | null => live

export function select(id: string): void {
  setView({ selected: id, notice: null })
  syncWatch()
}

/** Boots or shuts down a device, then reads the list again so the new state shows at once. */
export async function power(id: string, on: boolean): Promise<void> {
  setView({ notice: null })
  const error = await (on ? window.snowyDevices.boot(id) : window.snowyDevices.shutdown(id))
  if (error) setView({ notice: error })
  await refresh(current)
}

/** Sends input to the selected device. A failure shows as the notice. */
export async function sendInput(call: (api: Window['snowyDevices'], id: string) => Promise<string | null>): Promise<void> {
  if (!view.selected) return
  if (view.notice) setView({ notice: null })
  const error = await call(window.snowyDevices, view.selected)
  if (error) setView({ notice: error })
}
