import { z } from 'zod'

export type ToolDef = {
  description: string
  input: z.ZodRawShape
  /** A write tool changes a page. The user must allow it first. */
  write?: boolean
}

const tabId = z.string().min(1).describe('Tab ID from list_tabs or new_tab')
const ref = z.number().int().describe('Element ref from read_page or find')
const deviceId = z.string().min(1).describe('Device ID from device_list')
const devicePixel = z.number().int().min(0).describe('Device pixels from the top left')

export const TOOLS = {
  list_profiles: {
    description: 'List profiles. Each profile has its own logins and cookies.',
    input: {}
  },
  list_tabs: {
    description: 'List the tabs this agent may use. It sees only tabs it opened or the user attached.',
    input: {}
  },
  new_tab: {
    description: 'Open a tab in the background in the named profile. It never takes focus.',
    input: {
      profile: z.string().min(1).describe('Profile ID from list_profiles'),
      url: z.string().min(1).describe('http or https URL')
    }
  },
  close_tab: {
    description: 'Close a tab this agent opened. The user can reopen it.',
    input: { tabId }
  },
  navigate: {
    description: 'Load a URL in a tab and wait for the page to settle.',
    input: { tabId, url: z.string().min(1).describe('http or https URL') }
  },
  read_page: {
    description: 'Outline of the page: links, buttons, fields and headings, each with a stable ref.',
    input: { tabId }
  },
  get_page_text: {
    description: 'The visible text of the page, cut at 20000 characters.',
    input: { tabId }
  },
  find: {
    description: 'Find outline entries whose role or name contains the query.',
    input: { tabId, query: z.string().min(1) }
  },
  screenshot: {
    description: 'A JPEG of the tab as the agent sees it. Costs more than read_page, so use it to check layout or images.',
    input: { tabId }
  },
  click: {
    description: 'Click an element by ref. Returns the page state after the click.',
    input: { tabId, ref },
    write: true
  },
  type: {
    description: 'Replace the text of a field by ref. Set submit to press Enter after.',
    input: { tabId, ref, text: z.string(), submit: z.boolean().optional() },
    write: true
  },
  device_list: {
    description:
      'List the iOS simulators and Android emulators the user opened in the snowy Devices panel. Only these may be used.',
    input: {}
  },
  device_screenshot: {
    description:
      'A JPEG of a device screen. Device tools take x and y in device pixels, deviceWidth by deviceHeight in the result. If the image width is smaller, multiply a position in the image by deviceWidth / width.',
    input: { deviceId }
  },
  device_tap: {
    description: 'Tap a point on a device screen.',
    input: { deviceId, x: devicePixel, y: devicePixel },
    write: true
  },
  device_swipe: {
    description: 'Swipe from one point to another on a device screen. To scroll down, swipe up. ms is the duration and defaults to 300.',
    input: { deviceId, x1: devicePixel, y1: devicePixel, x2: devicePixel, y2: devicePixel, ms: z.number().int().min(50).max(3000).optional() },
    write: true
  },
  device_type: {
    description: 'Type text into the focused field of a device. Android takes ASCII text without the % character.',
    input: { deviceId, text: z.string().min(1).max(500) },
    write: true
  },
  device_key: {
    description: 'Press home, back or enter on a device. iOS has no back key.',
    input: { deviceId, key: z.enum(['home', 'back', 'enter']) },
    write: true
  },
  ask_user: {
    description:
      'Ask the user a question. It appears on snowy Home and waits up to 30 minutes for the answer. Give 2 to 4 short options when you can. Returns { kind, text }.',
    input: {
      question: z.string().min(1).max(500),
      options: z.array(z.string().min(1).max(80)).max(4).optional()
    }
  },
  action_status: {
    description: 'Result of an earlier call by its action ID. Use it after a dropped connection.',
    input: { actionId: z.string().min(1) }
  }
} satisfies Record<string, ToolDef>

export type ToolName = keyof typeof TOOLS

/** The tools by name, typed as plain definitions so the optional `write` flag is readable. */
export const toolDef = (name: ToolName): ToolDef => TOOLS[name]

export const isTool =(name: string): name is ToolName => Object.hasOwn(TOOLS, name)

/** Wire format: one JSON object per line over the private socket. */
export type WireRequest = { id: number; tool: string; args?: unknown }
export type WireResponse =
  | { id: number; ok: true; result: unknown; actionId?: string }
  | { id: number; ok: false; error: string }
