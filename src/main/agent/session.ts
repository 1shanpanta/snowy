/** One connection of an agent session. It can touch only its `tabs`, inside the profiles it was granted. */
export class AgentSession {
  private granted: Set<string>

  constructor(
    /** The session id the agent sent, or '' for none. */
    readonly id: string,
    readonly client: string,
    profiles: Iterable<string>,
    /** The tabs this session opened. Kept for its reconnects, so a dropped connection does not orphan them. */
    readonly scope: Set<string> = new Set(),
    /** The tabs the user shared with the client. One set for all its sessions. */
    readonly shared: Set<string> = new Set()
  ) {
    this.granted = new Set(profiles)
  }

  get profiles(): ReadonlySet<string> {
    return this.granted
  }

  /** The user added a space to the grant while this connection is live. */
  addProfile(profile: string): void {
    this.granted.add(profile)
  }

  /** The grant changed while this connection is live. */
  setProfiles(profiles: Iterable<string>): void {
    this.granted = new Set(profiles)
  }

  get tabs(): Set<string> {
    return new Set([...this.scope, ...this.shared])
  }

  allows(tabId: string): boolean {
    return this.tabs.has(tabId)
  }
}

/** Keeps the latest results by action ID, so an agent can ask what happened after a dropped call. */
export class ResultLog {
  private results = new Map<string, unknown>()

  constructor(private cap = 200) {}

  put(actionId: string, result: unknown): void {
    this.results.set(actionId, result)
    if (this.results.size > this.cap) {
      const oldest = this.results.keys().next().value
      if (oldest !== undefined) this.results.delete(oldest)
    }
  }

  get(actionId: string): { found: boolean; result?: unknown } {
    return this.results.has(actionId) ? { found: true, result: this.results.get(actionId) } : { found: false }
  }
}
