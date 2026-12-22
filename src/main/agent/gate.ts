import { ToolError } from './tools'

export const WRITE_WINDOW_MS = 10 * 60_000
const DENY_COOLDOWN_MS = 30_000

/** The connection that asked has gone, so the user gave no answer. */
export class Unanswered extends ToolError {
  constructor() {
    super('The connection closed before the user answered.')
  }
}

/**
 * One per client. After the user allows, the client may click and type until the window ends.
 * A denial blocks new questions for a short time, so a retrying agent cannot spam the user.
 */
export class WriteGate {
  private until = 0
  private deniedAt = -Infinity
  private asking: Promise<void> | null = null

  constructor(private now: () => number = Date.now) {}

  /** `ask` throws when the question was never answered. That is not a denial. */
  async require(ask: () => Promise<boolean>): Promise<void> {
    if (this.now() < this.until) return
    if (this.now() - this.deniedAt < DENY_COOLDOWN_MS) {
      throw new ToolError('The user denied a moment ago. Do not ask again yet.')
    }
    if (this.asking) {
      // Another call's question. When its connection goes, this call asks for itself.
      return this.asking.catch((error: unknown) => {
        if (!(error instanceof Unanswered)) throw error
        return this.require(ask)
      })
    }
    this.asking = this.run(ask).finally(() => {
      this.asking = null
    })
    await this.asking
  }

  private async run(ask: () => Promise<boolean>): Promise<void> {
    if (!(await ask())) {
      this.deniedAt = this.now()
      throw new ToolError('The user denied this action.')
    }
    this.until = this.now() + WRITE_WINDOW_MS
  }
}
