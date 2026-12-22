import { useEffect, useState } from 'react'

const SHOW_MS = 2600

/** A short confirmation from main. The page area covers the window, so it shows in the sidebar or the toolbar. */
export default function Toast() {
  const [text, setText] = useState('')
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = window.snowy.onNotice((next) => {
      clearTimeout(timer)
      setText(next)
      timer = setTimeout(() => setText(''), SHOW_MS)
    })
    return () => {
      off()
      clearTimeout(timer)
    }
  }, [])
  return (
    <div className="toast-slot" role="status" aria-live="polite">
      {text && <div className="notice">{text}</div>}
    </div>
  )
}
