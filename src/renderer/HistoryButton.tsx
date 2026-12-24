import { useRef } from 'react'
import { ArrowLeft, ArrowRight } from 'lucide-react'

const HOLD_MS = 500

/** Back or Forward. A right-click or a long press lists the pages on that side. */
export default function HistoryButton({ back, tabId, disabled }: { back: boolean; tabId: string | undefined; disabled: boolean }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // The press that opened the menu must not also go one page.
  const held = useRef(false)
  const Arrow = back ? ArrowLeft : ArrowRight
  const menu = () => tabId && window.snowy.historyMenu(tabId, back)
  const release = () => clearTimeout(timer.current)
  return (
    <button
      className="icon"
      aria-label={back ? 'Back' : 'Forward'}
      disabled={disabled}
      onContextMenu={() => {
        release()
        menu()
      }}
      onPointerDown={(e) => {
        held.current = false
        // Ctrl+click is a right-click on macOS.
        if (e.button !== 0 || e.ctrlKey) return
        timer.current = setTimeout(() => {
          held.current = true
          menu()
        }, HOLD_MS)
      }}
      onPointerUp={release}
      onPointerLeave={release}
      onClick={(e) => {
        // A click from the keyboard has no press before it, and its `detail` is 0.
        if (!tabId || (held.current && e.detail > 0)) return
        if (back) window.snowy.back(tabId)
        else window.snowy.forward(tabId)
      }}
    >
      <Arrow size={16} />
    </button>
  )
}
