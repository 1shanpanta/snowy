import { parseBlocks } from '../shared/blocks'
import type { Question } from '../shared/types'
import { CopyButton } from './CommandLine'

/** The agent's text, with each code block and table set apart and ready to copy. */
export default function QuestionText({ question }: { question: Question }) {
  // A block is named by its place. The text of a question never changes, so the place is a stable key.
  return parseBlocks(question.text).map((block, at) => {
    if (block.kind === 'text') return <p key={at}>{block.text}</p>
    const label = block.kind === 'code' ? 'Copy code' : 'Copy table'
    return (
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
        {/* Main reads the text by question id, so the answer the user is typing is never copied. */}
        <CopyButton label={label} title={label} copy={() => window.snowy.copyQuestion(question.id, at)} />
      </div>
    )
  })
}
