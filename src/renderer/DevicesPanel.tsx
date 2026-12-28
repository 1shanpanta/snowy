import { useSyncExternalStore } from 'react'
import { Power, Smartphone } from 'lucide-react'
import type { DeviceInfo, Platform } from '../shared/devices'
import { getView, power, select, subscribeView } from './devices-state'
import { onRowEnter } from './row'
import './devices.css'

const GROUPS: { platform: Platform; title: string }[] = [
  { platform: 'ios', title: 'iOS Simulator' },
  { platform: 'android', title: 'Android emulator' }
]

const STATE_TEXT = { shutdown: 'Off', booting: 'Starting', booted: 'On' } as const

function DeviceRow({ device, active }: { device: DeviceInfo; active: boolean }) {
  const on = device.state !== 'shutdown'
  return (
    <div
      className={`device-row${active ? ' active' : ''}`}
      tabIndex={0}
      onClick={() => select(device.id)}
      onKeyDown={onRowEnter(() => select(device.id))}
    >
      <Smartphone size={14} />
      <span className="title">{device.name}</span>
      <span className={`device-state ${device.state}`}>{STATE_TEXT[device.state]}</span>
      <button
        className="icon"
        aria-label={on ? `Shut down ${device.name}` : `Boot ${device.name}`}
        disabled={device.state === 'booting'}
        onClick={(e) => {
          e.stopPropagation()
          void power(device.id, !on)
        }}
      >
        <Power size={14} />
      </button>
    </div>
  )
}

/** The sidebar side of the Devices view: every simulator and emulator, with boot and shut down. */
export default function DevicesPanel() {
  const { list, selected, notice } = useSyncExternalStore(subscribeView, getView)
  return (
    <div className="panel">
      <div className="panel-list">
        {list === null && <p className="panel-empty">Reading devices...</p>}
        {list?.devices.length === 0 && <p className="panel-empty">No simulator or emulator found.</p>}
        {GROUPS.map(({ platform, title }) => {
          const devices = list?.devices.filter((device) => device.platform === platform) ?? []
          return devices.length === 0 ? null : (
            <section key={platform}>
              <div className="group-name">{title}</div>
              {devices.map((device) => (
                <DeviceRow key={device.id} device={device} active={device.id === selected} />
              ))}
            </section>
          )
        })}
        {list?.problems.map((problem) => (
          <p key={problem} className="panel-empty">
            {problem}
          </p>
        ))}
      </div>
      {notice && <p className="device-notice">{notice}</p>}
    </div>
  )
}
