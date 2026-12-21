import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export type Grant = { client: string; keyHash: string; profiles: string[]; expiresAt: number }

export const CLIENT_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/

const hash = (key: string) => createHash('sha256').update(key).digest('hex')

/** One grant per client. Only the hash of the key is stored, so a leaked grants file is no key. */
export class GrantStore {
  private grants = new Map<string, Grant>()

  constructor(initial: Grant[] = []) {
    for (const grant of initial) this.grants.set(grant.client, grant)
  }

  create(client: string, profiles: string[], ttlMs: number, now = Date.now()): string {
    const key = randomBytes(32).toString('base64url')
    this.grants.set(client, { client, keyHash: hash(key), profiles, expiresAt: now + ttlMs })
    return key
  }

  /** The grant of a client while it lasts, or null. */
  live(client: string, now = Date.now()): Grant | null {
    const grant = this.grants.get(client)
    return grant && grant.expiresAt > now ? grant : null
  }

  verify(client: string, key: string, now = Date.now()): Grant | null {
    const grant = this.live(client, now)
    if (!grant) return null
    const a = Buffer.from(grant.keyHash)
    const b = Buffer.from(hash(key))
    return a.length === b.length && timingSafeEqual(a, b) ? grant : null
  }

  /** Adds a space to a live grant. The key and the expiry stay as they were. False when there is no live grant. */
  addProfile(client: string, profile: string, now = Date.now()): boolean {
    const grant = this.grants.get(client)
    if (!grant || grant.expiresAt <= now) return false
    if (!grant.profiles.includes(profile)) grant.profiles = [...grant.profiles, profile]
    return true
  }

  /** Takes a deleted space out of every grant. Returns the clients that have no space left. */
  dropProfile(profile: string): string[] {
    for (const grant of this.grants.values()) grant.profiles = grant.profiles.filter((id) => id !== profile)
    return this.list()
      .filter((grant) => grant.profiles.length === 0)
      .map((grant) => grant.client)
  }

  revoke(client: string): boolean {
    return this.grants.delete(client)
  }

  list(): Grant[] {
    return [...this.grants.values()]
  }
}
