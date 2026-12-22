import type { WebContents } from 'electron'
import { withCdp, type Confirm } from './cdp'
import type { OutlineEntry } from './outline'

const TEXT_ROLES = new Set(['textbox', 'searchbox', 'spinbutton'])

export const isTextField = (role: string): boolean => TEXT_ROLES.has(role)

/** Fields that hold a secret the agent must not read back, by page and element ref. */
const filled = new WeakMap<WebContents, Set<number>>()

/** Takes the value out of every field that holds a secret, so read_page never returns it. */
export function hideSecrets(wc: WebContents, entries: OutlineEntry[]): OutlineEntry[] {
  const refs = filled.get(wc)
  if (!refs) return entries
  return entries.map((entry) => (refs.has(entry.ref) ? { ref: entry.ref, role: entry.role, name: entry.name } : entry))
}

/**
 * Focuses and masks the field. Only an input or a textarea keeps the value out of the page text. A password
 * field is masked too, because a "Show password" button turns it into plain text.
 */
const FOCUS_AND_MASK = `function () {
  if (!(this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement)) return false
  this.focus()
  if (!this.matches(':focus')) return false
  this.select()
  this.style.setProperty('-webkit-text-security', 'disc')
  return true
}`

/**
 * Puts the value in the field through the debugger. Returns false, with nothing typed, when the
 * element is not an input or takes no focus. The value is never logged and goes nowhere but into the page.
 */
export async function fillSecret(wc: WebContents, ref: number, value: string, confirm: Confirm): Promise<boolean> {
  const refs = filled.get(wc) ?? new Set<number>()
  filled.set(wc, refs)
  // Marked first, so the value stays hidden even if a later step fails after the text landed.
  refs.add(ref)
  return withCdp(wc, async (send) => {
    await send('DOM.enable')
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    const { object } = (await send('DOM.resolveNode', { backendNodeId: ref })) as { object: { objectId: string } }
    await confirm(send)
    const focused = (await send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: FOCUS_AND_MASK,
      returnByValue: true
    })) as { result?: { value?: unknown } }
    if (focused.result?.value !== true) return false
    await send('Input.insertText', { text: value })
    return true
  })
}
