/** One tool call of an agent, for the Activity list on Home. */
export type ActivityEntry = {
  /** When it started, in ms since 1970. */
  at: number
  client: string
  session: string
  tool: string
  /** Only what is safe to keep. Every other argument is replaced by its size. */
  args: Record<string, unknown>
  /** The name of the element the call was for. */
  target?: string
  url?: string
  /** How long it took, waits included. */
  ms: number
  /** `card`: the user allowed this call on a card. `window`: an earlier approval was still open. */
  approval?: 'card' | 'window'
  error?: string
  /** The size of the result as JSON. Not set for a failed call. */
  bytes?: number
}
