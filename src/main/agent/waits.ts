export type WaitKind = 'signin'

type Wait = { kind: WaitKind; release: AbortController }

/**
 * The agents that wait on the user right now. Home reads it to show the wait and a Continue
 * button. A wait ends when its tool call ends, and not before.
 */
export class WaitBoard {
  private waits = new Map<string, Set<Wait>>()

  constructor(private onChange: () => void) {}

  /** Marks the client as waiting. `released` fires when the user presses Continue. Call `end` when the wait is over. */
  begin(client: string, kind: WaitKind): { released: AbortSignal; end: () => void } {
    const wait: Wait = { kind, release: new AbortController() }
    const mine = this.waits.get(client) ?? new Set<Wait>()
    mine.add(wait)
    this.waits.set(client, mine)
    this.onChange()
    return {
      released: wait.release.signal,
      end: () => {
        if (!mine.delete(wait)) return
        if (mine.size === 0 && this.waits.get(client) === mine) this.waits.delete(client)
        this.onChange()
      }
    }
  }

  kindOf(client: string): WaitKind | null {
    return [...(this.waits.get(client) ?? [])][0]?.kind ?? null
  }

  /** The user says they are done. Releases every wait of the client. False when it had none. */
  release(client: string): boolean {
    const mine = this.waits.get(client)
    if (!mine || mine.size === 0) return false
    for (const wait of mine) wait.release.abort()
    return true
  }
}
