import type { Session } from 'electron'

/**
 * On macOS 15 and later the system picker opens and the handler does not run: the user picks there.
 * Older macOS has no such picker, so the share is refused with a reason. `permissions.ts` decides who may ask.
 */
export function wireScreenShare(session: Session, notify: (text: string) => void): void {
  session.setDisplayMediaRequestHandler(
    (_request, callback) => {
      notify('Screen sharing needs macOS 15 or later')
      callback(null)
    },
    { useSystemPicker: true }
  )
}
