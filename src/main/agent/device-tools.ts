import type { DeviceInfo } from '../../shared/devices'
import type { ToolName } from '../../shared/tools'
import type { AgentShot } from '../devices/shot'
import { DeviceError, type Device, type DeviceKey } from '../devices/types'

/** The part of the device service an agent tool may use. */
export type DeviceAccess = {
  openedDevices(): Promise<DeviceInfo[]>
  /** Throws a DeviceError unless the user opened the device in the Devices panel. */
  agentDevice(id: string): Promise<Device>
  screenshot(device: Device): Promise<AgentShot>
}

/** Called before an agent uses a device. It resolves when the user allows, and throws when not. */
export type RequireDevice = (describe: string, device: DeviceInfo) => Promise<void>

export type DeviceHooks = {
  requireDevice: RequireDevice
  pace: (site: string, guarded: boolean) => Promise<void>
  /** Fires when the agent's connection closes or the user takes its access away. */
  gone: AbortSignal
}

export type DeviceToolName = Extract<ToolName, `device_${string}`>

const DEFAULT_SWIPE_MS = 300
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}...` : text)

/** The device tools. They throw DeviceError, which the caller turns into a message for the agent. */
export async function callDeviceTool(
  devices: DeviceAccess,
  tool: DeviceToolName,
  args: Record<string, unknown>,
  { requireDevice, pace, gone }: DeviceHooks
): Promise<unknown> {
  if (tool === 'device_list') {
    const opened = await devices.openedDevices()
    return opened.length > 0 ? { devices: opened } : { devices: [], note: 'The user has not opened a device in the snowy Devices panel.' }
  }
  const device = await devices.agentDevice(String(args['deviceId']))
  const stillAllowed = () => {
    if (gone.aborted) throw new DeviceError('The user ended the access. Nothing was done.')
  }
  const act = async (what: string) => {
    await requireDevice(what, device)
    stillAllowed()
    await pace(`device:${device.id}`, false)
    stillAllowed()
  }
  const at = (key: string) => Number(args[key])

  switch (tool) {
    case 'device_screenshot':
      await requireDevice(`Look at the screen of ${device.name}`, device)
      stillAllowed()
      return { device: device.name, ...(await devices.screenshot(device)) }
    case 'device_tap':
      await act(`Tap (${at('x')}, ${at('y')}) on ${device.name}`)
      await device.tap(at('x'), at('y'))
      return { device: device.name, tapped: { x: at('x'), y: at('y') } }
    case 'device_swipe':
      await act(`Swipe on ${device.name}`)
      await device.swipe(at('x1'), at('y1'), at('x2'), at('y2'), args['ms'] === undefined ? DEFAULT_SWIPE_MS : at('ms'))
      return { device: device.name, swiped: true }
    case 'device_type':
      await act(`Type "${clip(String(args['text']), 60)}" on ${device.name}`)
      await device.typeText(String(args['text']))
      return { device: device.name, typed: true }
    case 'device_key':
      await act(`Press ${String(args['key'])} on ${device.name}`)
      await device.key(args['key'] as DeviceKey)
      return { device: device.name, pressed: String(args['key']) }
  }
}
