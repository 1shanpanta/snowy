import type { KeyboardEvent } from 'react'

/** Enter on a list row does what a click does. The buttons inside the row keep their own Enter. */
export const onRowEnter = (run: () => void) => (e: KeyboardEvent) => {
  if (e.key === 'Enter' && e.target === e.currentTarget) run()
}
