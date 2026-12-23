import { ToolError } from './tool-error'

export const WRITE_WINDOW_MS = 10 * 60_000
const DENY_COOLDOWN_MS = 30_000

/** The connection that asked has gone, so the user gave no answer. */
export class Unanswered extends ToolError {
  constructor(message = 'The connection closed before the user answered.') {
    super(message)
  }
}

/**
 * What the sessions of one client share for one kind of question. Their cards take turns, and a denial
 * covers them all, so a new session cannot ask again at once.
 */
export type Turns = { deniedAt: number; last?: Promise<unknown> }

export const newTurns = (): Turns => ({ deniedAt: -Infinity })

/**
 * One per session and thing asked about: a site, a link target or a device. After the user allows, the
 * session may act on it until the window ends. A denial blocks new questions for a short time, so a retrying agent cannot spam the user.
 */
export class WriteGate {
  private until = 0
  private asking: Promise<void> | null = null

  constructor(
    private now: () => number = Date.now,
    private turns: Turns = newTurns()
  ) {}

  /** True while an approval still lasts. */
  get open(): boolean {
    return this.now() < this.until
  }

  /** `ask` throws when the question was never answered. That is not a denial. */
  async require(ask: () => Promise<boolean>): Promise<'window' | 'card'> {
    if (this.open) return 'window'
    this.refuseAfterDenial()
    if (this.asking) {
      // Another call's question. When its connection goes, this call asks for itself.
      return this.asking.then(
        () => 'card' as const,
        (error: unknown) => {
          if (!(error instanceof Unanswered)) throw error
          return this.require(ask)
        }
      )
    }
    const turn = this.turns.last ? this.turns.last.then(() => this.run(ask)) : this.run(ask)
    this.turns.last = turn.catch(() => undefined)
    this.asking = turn.finally(() => {
      this.asking = null
    })
    await this.asking
    return 'card'
  }

  private refuseAfterDenial(): void {
    if (this.now() - this.turns.deniedAt < DENY_COOLDOWN_MS) {
      throw new ToolError('The user denied a moment ago. Do not ask again yet.')
    }
  }

  private async run(ask: () => Promise<boolean>): Promise<void> {
    // Again, because another session may have been denied while this one waited for its turn.
    this.refuseAfterDenial()
    if (!(await ask())) {
      this.turns.deniedAt = this.now()
      throw new ToolError('The user denied this action.')
    }
    this.until = this.now() + WRITE_WINDOW_MS
  }
}
