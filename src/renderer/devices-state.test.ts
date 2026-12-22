import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DeviceFailure, DeviceFrame, DeviceList } from '../shared/devices'

const BOOTED: DeviceList = { devices: [{ id: 'android:a', platform: 'android', name: 'a', state: 'booted' }], problems: [] }
const FRAME = { id: 'android:a', data: new Uint8Array([1]), mime: 'image/jpeg', width: 1, height: 1 }

let list: DeviceList | Error
let watchAnswer: string | null
let inputAnswer: string | null
let watched: (string | null)[]
let sendFrame: (frame: DeviceFrame) => void
let sendFailure: (failure: DeviceFailure) => void
let close: () => void
let state: typeof import('./devices-state')

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  list = BOOTED
  watchAnswer = null
  inputAnswer = null
  watched = []
  const snowyDevices = {
    list: async () => {
      if (list instanceof Error) throw list
      return list
    },
    watch: async (id: string | null) => {
      watched.push(id)
      return watchAnswer
    },
    tap: async () => inputAnswer,
    onFrame: (cb: typeof sendFrame) => ((sendFrame = cb), () => undefined),
    onFailure: (cb: typeof sendFailure) => ((sendFailure = cb), () => undefined)
  }
  vi.stubGlobal('window', { snowyDevices })
  state = await import('./devices-state')
  close = state.subscribeView(() => undefined)
  await vi.advanceTimersByTimeAsync(0)
})
afterEach(() => {
  close()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const frame = () => sendFrame({ ...FRAME, deviceWidth: 1, deviceHeight: 1, fps: 1, latencyMs: 1 })

it('asks for the stream again after a watch that failed, and takes the error back', async () => {
  watchAnswer = 'That device no longer exists.'
  state.select('android:a')
  await vi.advanceTimersByTimeAsync(0)
  expect(watched).toEqual(['android:a'])
  expect(state.getView().notice).toBe('That device no longer exists.')
  watchAnswer = null
  await vi.advanceTimersByTimeAsync(10_000)
  expect(watched).toEqual(['android:a', 'android:a'])
  expect(state.getView().notice).toBeNull()
})

it('keeps the open device and its stream when one list read of its platform fails', async () => {
  state.select('android:a')
  list = { devices: [], problems: ['Android: adb timed out.'] }
  await vi.advanceTimersByTimeAsync(2_000)
  expect(state.getView().selected).toBe('android:a')
  expect(state.getView().list?.devices).toHaveLength(1)
  expect(watched).toEqual(['android:a'])
})

it('drops the open device when it is gone and only the other platform fails', async () => {
  state.select('android:a')
  list = { devices: [], problems: ['iOS: xcrun timed out.'] }
  await vi.advanceTimersByTimeAsync(2_000)
  expect(state.getView().selected).toBeNull()
})

it('clears a capture error once frames arrive again', () => {
  state.select('android:a')
  sendFailure({ id: 'android:a', message: 'adb timed out.' })
  expect(state.getView().notice).toBe('adb timed out.')
  frame()
  expect(state.getView().notice).toBeNull()
})

it('keeps an input error while frames arrive, until the next input works', async () => {
  state.select('android:a')
  inputAnswer = 'Android cannot type the % character.'
  await state.sendInput((api, id) => api.tap(id, 1, 1))
  frame()
  expect(state.getView().notice).toBe(inputAnswer)
  inputAnswer = null
  await state.sendInput((api, id) => api.tap(id, 1, 1))
  expect(state.getView().notice).toBeNull()
})

it('clears a list error once the list reads again', async () => {
  list = new Error('ipc closed')
  await vi.advanceTimersByTimeAsync(2_000)
  expect(state.getView().notice).toBe('Could not read the device list.')
  list = BOOTED
  await vi.advanceTimersByTimeAsync(2_000)
  expect(state.getView().notice).toBeNull()
})
