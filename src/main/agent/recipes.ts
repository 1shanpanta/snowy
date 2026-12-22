import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { RecipeRun } from '../../shared/recipes'

export type RecipeStep = { text: string; stop: boolean }

/** A step list the user saved for a console. Steps count from 1 in everything an agent or the user sees. */
export type Recipe = { name: string; site: string; steps: RecipeStep[] }

/** `skipped` holds the names of files that were not valid recipes. */
export type RecipeLibrary = { recipes: Recipe[]; skipped: string[] }

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/
const MAX_STEPS = 100
const MAX_STEP_TEXT = 300
const MAX_FILE_BYTES = 64 * 1024

const oneLine = (text: string) => text.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim()

/** A host has no scheme, port or path: the URL parser must give the same text back. */
function isHost(text: string): boolean {
  try {
    return text !== '' && new URL(`https://${text}`).hostname === text
  } catch {
    return false
  }
}

/**
 * Reads one recipe file. `stem` is the file name without .json and must equal the name inside,
 * so a name always points at one file. One bad step makes the whole file invalid, because
 * dropping a step would move the numbers of the steps after it.
 */
export function parseRecipe(stem: string, text: string): Recipe | null {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null) return null
  const { name, site, steps } = data as Record<string, unknown>
  if (name !== stem || !NAME.test(stem) || typeof site !== 'string') return null
  const host = site.trim().toLowerCase()
  if (!isHost(host)) return null
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > MAX_STEPS) return null
  const parsed: RecipeStep[] = []
  for (const item of steps) {
    const { text: stepText, stop } = (item ?? {}) as Record<string, unknown>
    const line = typeof stepText === 'string' ? oneLine(stepText) : ''
    if (!line || line.length > MAX_STEP_TEXT || (stop !== undefined && typeof stop !== 'boolean')) return null
    parsed.push({ text: line, stop: stop === true })
  }
  return { name: stem, site: host, steps: parsed }
}

/** Reads every recipe in a folder. A missing folder is an empty library, and a bad file is listed in `skipped`. */
export function loadRecipes(dir: string): RecipeLibrary {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return { recipes: [], skipped: [] }
  }
  const library: RecipeLibrary = { recipes: [], skipped: [] }
  // isFile is false for a symlink, so a link cannot point a recipe at another file.
  for (const entry of entries.filter((e) => e.isFile() && e.name.endsWith('.json')).toSorted((a, b) => a.name.localeCompare(b.name))) {
    const path = join(dir, entry.name)
    let recipe: Recipe | null = null
    try {
      if (statSync(path).size <= MAX_FILE_BYTES) recipe = parseRecipe(entry.name.slice(0, -'.json'.length), readFileSync(path, 'utf8'))
    } catch {
      // unreadable counts as invalid
    }
    if (recipe) library.recipes.push(recipe)
    else library.skipped.push(entry.name)
  }
  return library
}

/**
 * Whether an agent may move from step `current` (0 before the first) to step `step`.
 * It may go back, repeat, or go forward, but not past a stop it has not reported.
 * Returns the reason to refuse, or null.
 */
export function checkStep(recipe: Recipe, current: number, step: number): string | null {
  if (step < 1 || step > recipe.steps.length) return `Recipe "${recipe.name}" has steps 1 to ${recipe.steps.length}.`
  const skipped = recipe.steps.findIndex((s, i) => s.stop && i + 1 > current && i + 1 < step)
  if (skipped < 0) return null
  return `Step ${skipped + 1} is a stop. Report step ${skipped + 1} with recipe_step, then ask the user with ask_user before you go on.`
}

/** The run for Home, as it stands at `step`. The step must be valid for the recipe. */
export function describeRun(client: string, recipe: Recipe, step: number): RecipeRun {
  const here = recipe.steps[step - 1]
  const later = recipe.steps.findIndex((s, i) => s.stop && i + 1 > step)
  const next = recipe.steps[later]
  return {
    client,
    recipe: recipe.name,
    site: recipe.site,
    step,
    total: recipe.steps.length,
    text: here?.text ?? '',
    stop: here?.stop ?? false,
    nextStop: next ? { step: later + 1, text: next.text } : null
  }
}

/** Where each agent is in each recipe, in memory. A run keeps its own copy of the text, so Home never reads a file. */
export class RecipeRuns {
  private runs = new Map<string, Map<string, RecipeRun>>()

  constructor(private onChange: () => void) {}

  /** The step the agent last reported, or 0. A finished run counts as 0, so the next run meets every stop again. */
  current(client: string, name: string): number {
    const run = this.runs.get(client)?.get(name)
    return !run || run.step === run.total ? 0 : run.step
  }

  record(client: string, recipe: Recipe, step: number): RecipeRun {
    const run = describeRun(client, recipe, step)
    const own = this.runs.get(client) ?? new Map<string, RecipeRun>()
    own.set(recipe.name, run)
    this.runs.set(client, own)
    this.onChange()
    return run
  }

  list(): RecipeRun[] {
    return [...this.runs.values()].flatMap((own) => [...own.values()])
  }

  /** Forgets the runs of one agent, or of all agents. */
  drop(client?: string): void {
    if (client === undefined) this.runs.clear()
    else this.runs.delete(client)
    this.onChange()
  }
}
