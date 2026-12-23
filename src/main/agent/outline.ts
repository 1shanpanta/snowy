import { clip } from '../../shared/clip'
import { plain } from '../plain'

export type AxNode = {
  ignored?: boolean
  role?: { value?: unknown }
  name?: { value?: unknown }
  value?: { value?: unknown }
  backendDOMNodeId?: number
}

export type OutlineEntry = { ref: number; role: string; name: string; value?: string; hidden?: boolean }

const ACTIONABLE = new Set([
  'button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'menuitem',
  'tab', 'switch', 'slider', 'spinbutton', 'option', 'heading'
])
const FIELDS = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton'])
/** With the reply limit, these keep a page of the outline inside one socket line. */
const MAX_NAME = 300
const MAX_VALUE = 1000

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** Keeps the nodes an agent can act on. The ref is the DOM backend node ID, stable while the element lives. */
export function outlineFromAx(nodes: AxNode[]): OutlineEntry[] {
  const entries: OutlineEntry[] = []
  for (const node of nodes) {
    if (node.ignored || node.backendDOMNodeId === undefined) continue
    const role = text(node.role?.value)
    if (!ACTIONABLE.has(role)) continue
    const label = text(node.name?.value)
    if (!label && !FIELDS.has(role)) continue
    // No tab or new line in a name, so page text cannot fake a value in `outlineLine`.
    const name = label && clip(plain(label).replace(/\s+/g, ' '), MAX_NAME, '...')
    const entry: OutlineEntry = { ref: node.backendDOMNodeId, role, name }
    // A number field and a slider give their value as a number.
    const raw = node.value?.value
    const value = typeof raw === 'number' ? String(raw) : text(raw)
    if (value) entry.value = clip(value, MAX_VALUE, '...')
    entries.push(entry)
  }
  return entries
}

/** No JSON inside a line: a second escape could grow a reply over the socket line limit. */
export const outlineLine = ({ ref, role, name, value, hidden }: OutlineEntry): string =>
  `${ref} ${hidden ? 'hidden ' : ''}${role} ${name}${value === undefined ? '' : `\t${value}`}`

/** The items from `offset` on. `total` and `next` come only when something is left after them. */
export function pageOf<T>(all: T[], offset: number, limit: number): { items: T[]; total?: number; next?: number } {
  const items = all.slice(offset, offset + limit)
  const next = offset + items.length
  return { items, ...(next < all.length ? { total: all.length, next } : {}) }
}

export function findInOutline(entries: OutlineEntry[], query: string): OutlineEntry[] {
  const needle = query.toLowerCase()
  return entries.filter((e) => e.role.includes(needle) || e.name.toLowerCase().includes(needle))
}
