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

  /** `card` makes it a request for help on one tab. */
  ask(client: string, text: string, options: string[], gone: AbortSignal, card?: { tabId: string; timeoutMs: number }): Promise<Reply> {
    if (this.list().filter((q) => q.client === client).length >= OPEN_PER_CLIENT) {
      throw new ToolError('Too many open questions. Wait for the user to answer one.')
    }
    return new Promise((resolve) => {
      const id = this.newId()
      const timer = setTimeout(() => settle({ kind: 'none', text: '' }), card?.timeoutMs ?? this.timeoutMs)
      const settle = (reply: Reply) => {
        if (!this.open.delete(id)) return
        clearTimeout(timer)
        resolve(reply)
        this.onChange()
      }
      const question = { id, client, text, options, askedAt: Date.now(), ...(card ? { tabId: card.tabId } : {}) }
      this.open.set(id, { question, settle })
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
    if (entry.question.tabId !== undefined && reply.kind !== 'choice') return false
    entry.settle({ kind: reply.kind, text: clip(reply.text, 2000) })
    return true
  }

  /** Ends the open questions with no answer: all, or those of one client, of one tab, or of both. */
  drop(client?: string, tabId?: string): void {
    for (const { question, settle } of [...this.open.values()]) {
      if (client !== undefined && question.client !== client) continue
      if (tabId === undefined || question.tabId === tabId) settle({ kind: 'none', text: '' })
    }
  }
}
