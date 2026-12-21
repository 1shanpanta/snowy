import { ipcMain, type BrowserWindow } from 'electron'
import type { DeviceKey } from '../../shared/devices'
import { encodeJpeg } from './encode'
import { realHub } from './hub'
import { DeviceService } from './service'
import { DeviceError } from './types'

const KEYS: readonly string[] = ['home', 'back', 'enter'] satisfies DeviceKey[]
const MIN_SWIPE_MS = 50
const MAX_SWIPE_MS = 3_000

const isStr = (value: unknown): value is string => typeof value === 'string'
const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** Runs a device call for the window. It answers with the error text, or null when the call worked. */
async function outcome(work: () => Promise<unknown>): Promise<string | null> {
  try {
    await work()
    return null
  } catch (error) {
    if (error instanceof DeviceError) return error.message
    console.error('device call failed', error)
    return 'The device call failed.'
  }
}

/** Makes the device service and connects it to the window. Only the window's own page may call it. */
export function startDevices(getWindow: () => BrowserWindow): DeviceService {
  const live = () => {
    const win = getWindow()
    return win.isDestroyed() ? null : win.webContents
  }
  const service = new DeviceService(realHub(), encodeJpeg, {
    frame: (frame) => live()?.send('devices:frame', frame),
    failure: (failure) => live()?.send('devices:failure', failure)
  })
  const fromChrome = (e: { sender: unknown }) => e.sender === live()
  const refused = 'Not allowed.'

  ipcMain.handle('devices:list', (e) => (fromChrome(e) ? service.list() : { devices: [], problems: [] }))
  ipcMain.handle('devices:boot', (e, id) => (fromChrome(e) && isStr(id) ? outcome(() => service.boot(id)) : refused))
  ipcMain.handle('devices:shutdown', (e, id) => (fromChrome(e) && isStr(id) ? outcome(() => service.shutdown(id)) : refused))
  ipcMain.handle('devices:watch', (e, id) =>
    fromChrome(e) && (id === null || isStr(id)) ? outcome(() => service.watch(id)) : refused
  )
  ipcMain.handle('devices:tap', (e, id, x, y) =>
    fromChrome(e) && isStr(id) && isNum(x) && isNum(y) ? outcome(() => service.tap(id, x, y)) : refused
  )
  ipcMain.handle('devices:swipe', (e, id, x1, y1, x2, y2, ms) => {
    if (!fromChrome(e) || !isStr(id) || ![x1, y1, x2, y2, ms].every(isNum)) return refused
    const duration = Math.min(Math.max(ms, MIN_SWIPE_MS), MAX_SWIPE_MS)
    return outcome(() => service.swipe(id, x1, y1, x2, y2, duration))
  })
  ipcMain.handle('devices:key', (e, id, key) =>
    fromChrome(e) && isStr(id) && isStr(key) && KEYS.includes(key) ? outcome(() => service.key(id, key as DeviceKey)) : refused
  )
  return service
}
