/** File types a tab shows inline. A tab cannot show anything else, such as a zip or a document: it stays blank. */
const IN_TAB = new Set([
  'html', 'htm', 'svg', 'pdf', 'txt', 'json', 'xml', 'log',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico',
  'mp4', 'm4v', 'mov', 'webm', 'mp3', 'wav', 'ogg', 'm4a', 'flac', 'opus'
])

/** True when a tab can show the file at `path`. The test uses the extension only. */
export function opensInTab(path: string): boolean {
  const dot = path.lastIndexOf('.')
  if (dot < path.lastIndexOf('/') + 1) return false
  return IN_TAB.has(path.slice(dot + 1).toLowerCase())
}
