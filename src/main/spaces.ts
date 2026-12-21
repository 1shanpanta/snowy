import type { Group, Profile } from '../shared/types'

/** The one space a fresh install starts with. The user adds, renames and removes the rest. */
export const DEFAULT_SPACES: Profile[] = [{ id: 'personal', name: 'Personal' }]

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/

/** Reads spaces.json. Anything that is not a list of valid spaces gives the default, so a bad file never blocks start. */
export function parseSpaces(text: string): Profile[] {
  try {
    const data: unknown = JSON.parse(text)
    if (!Array.isArray(data)) return DEFAULT_SPACES
    const seen = new Set<string>()
    const spaces: Profile[] = []
    for (const item of data) {
      const { id, name } = (item ?? {}) as Record<string, unknown>
      if (typeof id !== 'string' || typeof name !== 'string' || !ID.test(id) || !name.trim() || seen.has(id)) continue
      seen.add(id)
      spaces.push({ id, name: name.trim().slice(0, 40) })
    }
    return spaces.length ? spaces : DEFAULT_SPACES
  } catch {
    return DEFAULT_SPACES
  }
}

/** Every space starts with one group named Main. */
export const mainGroups = (spaces: Profile[]): Group[] =>
  spaces.map((space) => ({ id: `${space.id}-main`, profileId: space.id, name: 'Main' }))
