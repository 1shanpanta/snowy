/** How the page on screen reached the user. `local` is plain http that never leaves this machine. */
export type Connection = 'secure' | 'insecure' | 'untrusted' | 'local' | 'file'

export const CONNECTION_TEXT: Record<Connection, string> = {
  secure: 'Connection is secure',
  insecure: 'Connection is not secure',
  untrusted: 'The certificate is not trusted',
  local: 'This page comes from this computer',
  file: 'A file on this computer'
}
