import { z } from 'zod'
import { toolDef, type ToolName } from './tools'

/** A list field takes JSON, for example options=["Yes","No"]. Anything that is not JSON stays text. */
function asJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

/** Turns `key=value` words into tool arguments. A value takes the first type the tool schema accepts. */
export function parseToolArgs(tool: ToolName, words: string[]): Record<string, unknown> {
  const shape = toolDef(tool).input
  const args: Record<string, unknown> = {}
  for (const word of words) {
    const at = word.indexOf('=')
    if (at < 1) throw new Error(`Expected key=value, got "${word}"`)
    const key = word.slice(0, at)
    const raw = word.slice(at + 1)
    const field = shape[key]
    // Number('') is 0, so an empty value stays text and the server refuses it for a number field.
    const number = raw.trim() ? Number(raw) : raw
    const candidates: unknown[] = [raw, number, raw === 'true' ? true : raw === 'false' ? false : raw, asJson(raw)]
    args[key] = field ? (candidates.find((value) => z.safeParse(field, value).success) ?? raw) : raw
  }
  return args
}
