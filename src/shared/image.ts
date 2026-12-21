/** Takes the base64 `image` field off a tool result, so a client can show it as a picture instead of text. */
export function splitImage(result: unknown): { rest: unknown; image: string | null } {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) return { rest: result, image: null }
  const { image, ...rest } = result as Record<string, unknown>
  return typeof image === 'string' ? { rest, image } : { rest: result, image: null }
}
