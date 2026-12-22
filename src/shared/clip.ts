/** Cuts a text to `max` UTF-16 units and adds `more`. The cut never keeps half of an emoji. */
export function clip(text: string, max: number, more = ''): string {
  if (text.length <= max) return text
  const code = text.charCodeAt(max - 1)
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max) + more
}
