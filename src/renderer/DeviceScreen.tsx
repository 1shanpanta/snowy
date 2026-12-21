import { useRef, useSyncExternalStore, type PointerEvent } from 'react'
import { ArrowLeft, Circle, CornerDownLeft, Power } from 'lucide-react'
import type { DeviceKey } from '../shared/devices'
import { toGesture, type Press } from './device-input'
import { getFrame, getView, power, sendInput, subscribeFrame, subscribeView } from './devices-state'
import './devices.css'

const press = (e: PointerEvent): Press => ({ x: e.clientX, y: e.clientY, at: e.timeStamp })

/** The page-area side of the Devices view: the live screen of the selected device. */
export default function DeviceScreen() {
  const { list, selected } = useSyncExternalStore(subscribeView, getView)
  const live = useSyncExternalStore(subscribeFrame, getFrame)
  const down = useRef<Press | null>(null)
  const device = list?.devices.find((d) => d.id === selected)

  if (!device) {
    return (
      <main className="device-screen">
        <p className="devices-empty">Pick a simulator or emulator on the left.</p>
      </main>
    )
  }

  const release = (e: PointerEvent<HTMLImageElement>) => {
    const start = down.current
    down.current = null
    if (!start || !live) return
    const box = e.currentTarget.getBoundingClientRect()
    const gesture = toGesture(start, press(e), box, live.frame)
    if (gesture?.kind === 'tap') void sendInput((api, id) => api.tap(id, gesture.x, gesture.y))
    else if (gesture) {
      void sendInput((api, id) => api.swipe(id, gesture.x1, gesture.y1, gesture.x2, gesture.y2, gesture.ms))
    }
  }

  const key = (name: DeviceKey) => void sendInput((api, id) => api.key(id, name))

  return (
    <main className="device-screen">
      <header className="device-bar">
        <span className="device-name">{device.name}</span>
        {live && live.frame.id === device.id && (
          <span className="dim">
            {live.frame.fps.toFixed(1)} fps, {Math.round(live.frame.latencyMs)} ms
          </span>
        )}
        <span className="spacer" />
        {device.state === 'booted' && (
          <>
            <button className="device-button" onClick={() => key('home')}>
              <Circle size={14} />
              Home
            </button>
            {device.platform === 'android' && (
              <button className="device-button" onClick={() => key('back')}>
                <ArrowLeft size={14} />
                Back
              </button>
            )}
            <button className="device-button" onClick={() => key('enter')}>
              <CornerDownLeft size={14} />
              Enter
            </button>
          </>
        )}
      </header>
      <div className="device-stage">
        {device.state === 'booted' && live && live.frame.id === device.id ? (
          <img
            src={live.url}
            alt={`Screen of ${device.name}`}
            draggable={false}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              down.current = press(e)
            }}
            onPointerUp={release}
            onPointerCancel={() => (down.current = null)}
          />
        ) : device.state === 'shutdown' ? (
          <div className="device-off">
            <p className="dim">{device.name} is off.</p>
            <button className="device-button" onClick={() => void power(device.id, true)}>
              <Power size={14} />
              Boot
            </button>
          </div>
        ) : (
          <p className="devices-empty">{device.state === 'booting' ? `${device.name} is starting...` : 'Waiting for the first frame...'}</p>
        )}
      </div>
    </main>
  )
}
