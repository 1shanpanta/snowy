import { useState } from 'react'
import { Check, Copy } from 'lucide-react'

/** `copy` gives false when nothing was copied. */
export function CopyButton({ label, title, copy }: { label: string; title?: string; copy: () => Promise<boolean> }) {
  const [copied, setCopied] = useState(false)
  const onCopy = async () => {
    if (!(await copy())) return
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <button className="icon copy" aria-label={label} title={title} onClick={onCopy}>
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </button>
  )
}

/** A terminal command with a copy button. */
export default function CommandLine({ text, label, copy }: { text: string; label: string; copy: () => Promise<boolean> }) {
  return (
    <div className="command">
      <code>{text}</code>
      <CopyButton label={label} copy={copy} />
    </div>
  )
}
