import { randomUUID } from 'node:crypto'
import { clip } from '../../shared/clip'
import type { Question, Reply } from '../../shared/types'
import { ToolError } from './tool-error'

export const QUESTION_TIMEOUT_MS = 30 * 60_000
const OPEN_PER_CLIENT = 3

type Open = { question: Question; settle: (reply: Reply) => void }

/**
 * Questions that agents ask the user. A question stays here until the user answers, 30 minutes
 * pass, or the agent that asked goes away. Each settles exactly once.
 */
export class QuestionBoard {
  private open = new Map<string, Open>()

  constructor(
    private onChange: () => void,
    private timeoutMs = QUESTION_TIMEOUT_MS,
    private newId: () => string = randomUUID
  ) {}

  ask(client: string, text: string, options: string[], gone: AbortSignal): Promise<Reply> {
    if (this.list().filter((q) => q.client === client).length >= OPEN_PER_CLIENT) {
      throw new ToolError('Too many open questions. Wait for the user to answer one.')
    }
    return new Promise((resolve) => {
      const id = this.newId()
      const timer = setTimeout(() => settle({ kind: 'none', text: '' }), this.timeoutMs)
      const settle = (reply: Reply) => {
        if (!this.open.delete(id)) return
        clearTimeout(timer)
        resolve(reply)
        this.onChange()
      }
      this.open.set(id, { question: { id, client, text, options, askedAt: Date.now() }, settle })
      gone.addEventListener('abort', () => settle({ kind: 'none', text: '' }), { once: true })
      this.onChange()
    })
  }

  list(): Question[] {
    return [...this.open.values()].map((entry) => entry.question)
  }

  /** Answers one question. A choice must be one of its options, so a card cannot invent an answer. */
  answer(id: string, reply: Reply): boolean {
    const entry = this.open.get(id)
    if (!entry) return false
    if (reply.kind === 'choice' && !entry.question.options.includes(reply.text)) return false
    entry.settle({ kind: reply.kind, text: clip(reply.text, 2000) })
    return true
  }

  /** Ends every open question of one client, or of all clients, with no answer. */
  drop(client?: string): void {
    for (const entry of [...this.open.values()]) {
      if (client === undefined || entry.question.client === client) entry.settle({ kind: 'none', text: '' })
    }
  }
}
