import type { MouseEvent } from 'react'

/** For a control that opens a tab. Cmd+click and a middle click leave the new tab behind, as a link does. */
export const behindClicks = (open: (behind: boolean) => void) => ({
  onClick: (e: MouseEvent) => open(e.metaKey && !e.shiftKey),
  onAuxClick: (e: MouseEvent) => {
    if (e.button === 1) open(true)
  }
})
