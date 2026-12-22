import { clip } from '../../shared/clip'

export type AxNode = {
  ignored?: boolean
  role?: { value?: unknown }
  name?: { value?: unknown }
  value?: { value?: unknown }
  backendDOMNodeId?: number
}

export type OutlineEntry = { ref: number; role: string; name: string; value?: string }

const ACTIONABLE = new Set([
  'button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'menuitem',
  'tab', 'switch', 'slider', 'spinbutton', 'option', 'heading'
])
const FIELDS = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton'])
/** With the entry limit, these keep a whole outline inside one socket line. */
const MAX_NAME = 300
const MAX_VALUE = 1000

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** Keeps the nodes an agent can act on. The ref is the DOM backend node ID, stable while the element lives. */
export function outlineFromAx(nodes: AxNode[], limit = 400): OutlineEntry[] {
  const entries: OutlineEntry[] = []
  for (const node of nodes) {
    if (node.ignored || node.backendDOMNodeId === undefined) continue
    const role = text(node.role?.value)
    if (!ACTIONABLE.has(role)) continue
    const name = text(node.name?.value)
    if (!name && !FIELDS.has(role)) continue
    const entry: OutlineEntry = { ref: node.backendDOMNodeId, role, name: clip(name, MAX_NAME, '...') }
    // A number field and a slider give their value as a number.
    const raw = node.value?.value
    const value = typeof raw === 'number' ? String(raw) : text(raw)
    if (value) entry.value = clip(value, MAX_VALUE, '...')
    entries.push(entry)
    if (entries.length >= limit) break
  }
  return entries
}

export function findInOutline(entries: OutlineEntry[], query: string): OutlineEntry[] {
  const needle = query.toLowerCase()
  return entries.filter((e) => e.role.includes(needle) || e.name.toLowerCase().includes(needle))
}
