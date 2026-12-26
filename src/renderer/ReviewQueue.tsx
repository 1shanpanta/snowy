import { useState } from 'react'
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react'
import type { Mention } from '../shared/mentions'
import { behindClicks } from './behind'
import './review.css'

/** The pull requests agents mentioned, newest first. Open shows one with its links, each as a tab. */
export default function ReviewQueue({ mentions, names }: { mentions: Mention[]; names: Record<string, string> }) {
  const queue = mentions.filter((mention) => mention.kind === 'pr')
  // The place is the mention's id, so a new pull request arriving does not move the one on screen.
  const [pickedId, setPickedId] = useState<string | null>(null)
  const index = Math.max(0, queue.findIndex((mention) => mention.id === pickedId))
  const current = queue[index]
  if (!current) return null
  // Pinned as soon as it shows, also before the first Previous or Next.
  if (current.id !== pickedId) setPickedId(current.id)
  const move = (step: number) => setPickedId(queue[index + step]?.id ?? current.id)

  return (
    <section>
      <h2>Review</h2>
      <div className="review">
        <div className="title">{current.label}</div>
        <div className="dim">
          {current.client} · {names[current.profile] ?? current.profile}
        </div>
        {current.links.length > 0 && (
          <ul>
            {current.links.map((link) => (
              <li key={link.url}>{link.label}</li>
            ))}
          </ul>
        )}
        <div className="bar">
          <button onClick={() => move(-1)} disabled={index === 0}>
            <ChevronLeft size={14} />
            Previous
          </button>
          <button onClick={() => move(1)} disabled={index === queue.length - 1}>
            Next
            <ChevronRight size={14} />
          </button>
          <span className="dim pos">
            {index + 1} of {queue.length}
          </span>
          <button className="open" {...behindClicks((behind) => window.snowy.openMention(current.id, behind))}>
            <ExternalLink size={14} />
            Open
          </button>
        </div>
      </div>
    </section>
  )
}
