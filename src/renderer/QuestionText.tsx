import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { parseBlocks } from '../shared/blocks'
import type { Question } from '../shared/types'

/**
 * Copies a question, or one of its blocks. Main reads the text from the question by id, so the answer
 * the user is typing is never copied.
 */
export function CopyButton({ id, block, label }: { id: string; block?: number; label: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (!(await window.snowy.copyQuestion(id, block))) return
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <button className="icon copy" aria-label={label} title={label} onClick={copy}>
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </button>
  )
}

/** The agent's text, with each code block and table set apart and ready to copy. */
export default function QuestionText({ question }: { question: Question }) {
  // A block is named by its place. The text of a question never changes, so the place is a stable key.
  return parseBlocks(question.text).map((block, at) =>
    block.kind === 'text' ? (
      <p key={at}>{block.text}</p>
    ) : (
      <div key={at} className="block">
        <div className="scroll">
          {block.kind === 'code' ? (
            <pre>{block.text}</pre>
          ) : (
            <table>
              <thead>
                <tr>
                  {block.rows[0]!.map((cell, column) => (
                    <th key={column}>{cell}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.slice(1).map((row, line) => (
                  <tr key={line}>
                    {row.map((cell, column) => (
                      <td key={column}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <CopyButton id={question.id} block={at} label={block.kind === 'code' ? 'Copy code' : 'Copy table'} />
      </div>
    )
  )
}
