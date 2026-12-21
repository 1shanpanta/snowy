/** One connected agent. It can touch only the tabs in its scope, inside the profiles it was granted. */
export class AgentSession {
  private granted: Set<string>

  constructor(
    readonly id: string,
    readonly client: string,
    profiles: Iterable<string>,
    /** Shared across reconnects of one client, so a dropped connection does not orphan its tabs. */
    readonly scope: Set<string> = new Set()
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

  allows(tabId: string): boolean {
    return this.scope.has(tabId)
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
