/**
 * The agents that wait on the user right now. Home reads it to show the wait and a Continue
 * button. A wait ends when its tool call ends, and not before.
 */
export class WaitBoard {
  private waits = new Map<string, Set<AbortController>>()

  constructor(private onChange: () => void) {}

  /** Marks the client as waiting. `released` fires when the user presses Continue. Call `end` when the wait is over. */
  begin(client: string): { released: AbortSignal; end: () => void } {
    const release = new AbortController()
    const mine = this.waits.get(client) ?? new Set<AbortController>()
    mine.add(release)
    this.waits.set(client, mine)
    this.onChange()
    return {
      released: release.signal,
      end: () => {
        if (!mine.delete(release)) return
        if (mine.size === 0) this.waits.delete(client)
        this.onChange()
      }
    }
  }

  /** A sign-in is the only thing an agent waits for. */
  kindOf(client: string): 'signin' | null {
    return this.waits.has(client) ? 'signin' : null
  }

  /** The user says they are done. Releases every wait of the client. False when it had none. */
  release(client: string): boolean {
    const mine = this.waits.get(client)
    if (!mine) return false
    for (const release of mine) release.abort()
    return true
  }
}
