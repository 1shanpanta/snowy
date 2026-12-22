import { useState } from 'react'
import { Check, Copy } from 'lucide-react'

/** A terminal command with a copy button. `copy` gives false when nothing was copied. */
export default function CommandLine({ text, label, copy }: { text: string; label: string; copy: () => Promise<boolean> }) {
  const [copied, setCopied] = useState(false)
  const onCopy = async () => {
    if (!(await copy())) return
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className="command">
      <code>{text}</code>
      <button className="icon" aria-label={label} onClick={onCopy}>
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </button>
    </div>
  )
}
