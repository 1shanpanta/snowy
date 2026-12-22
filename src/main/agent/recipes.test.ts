import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkStep, describeRun, loadRecipes, parseRecipe, RecipeRuns, type Recipe } from './recipes'

const file = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ name: 'release', site: 'appstoreconnect.apple.com', steps: [{ text: 'Open the app' }], ...over })

describe('parseRecipe', () => {
  it('reads a valid recipe, and a missing stop means false', () => {
    const steps = [{ text: 'Open the app' }, { text: 'Submit', stop: true }]
    expect(parseRecipe('release', file({ steps }))).toEqual({
      name: 'release',
      site: 'appstoreconnect.apple.com',
      steps: [
        { text: 'Open the app', stop: false },
        { text: 'Submit', stop: true }
      ]
    })
  })

  it('refuses text that is not JSON or not an object', () => {
    for (const bad of ['', '{', 'null', '[]', '"x"', '3']) expect(parseRecipe('release', bad)).toBeNull()
  })

  it('refuses a name that differs from the file name', () => {
    expect(parseRecipe('other', file())).toBeNull()
    expect(parseRecipe('Release', file({ name: 'Release' }))).toBeNull()
  })

  it('refuses a site that is not a plain host', () => {
    for (const site of ['', 'https://a.com', 'a.com/path', 'a.com:8080', 'a b', 42]) {
      expect(parseRecipe('release', file({ site }))).toBeNull()
    }
    expect(parseRecipe('release', file({ site: 'Dash.Cloudflare.com' }))).toMatchObject({ site: 'dash.cloudflare.com' })
  })

  it('refuses a recipe with no steps, too many steps, or one bad step', () => {
    expect(parseRecipe('release', file({ steps: [] }))).toBeNull()
    expect(parseRecipe('release', file({ steps: Array(101).fill({ text: 'x' }) }))).toBeNull()
    expect(parseRecipe('release', file({ steps: [{ text: 'ok' }, { text: '  ' }] }))).toBeNull()
    expect(parseRecipe('release', file({ steps: [{ text: 'ok' }, { text: 'x'.repeat(301) }] }))).toBeNull()
    expect(parseRecipe('release', file({ steps: [{ text: 'ok', stop: 'yes' }] }))).toBeNull()
    expect(parseRecipe('release', file({ steps: ['ok'] }))).toBeNull()
    expect(parseRecipe('release', file({ steps: [null] }))).toBeNull()
  })

  it('puts a step on one line', () => {
    const recipe = parseRecipe('release', file({ steps: [{ text: ' a\n\tb ' }] }))
    expect(recipe?.steps[0]?.text).toBe('a b')
  })
})

describe('loadRecipes', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'snowy-recipes-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('returns an empty library when the folder does not exist', () => {
    expect(loadRecipes(join(dir, 'missing'))).toEqual({ recipes: [], skipped: [] })
  })

  it('loads good files in name order and lists the bad ones instead of failing', () => {
    writeFileSync(join(dir, 'zeta.json'), file({ name: 'zeta' }))
    writeFileSync(join(dir, 'alpha.json'), file({ name: 'alpha' }))
    writeFileSync(join(dir, 'broken.json'), '{ not json')
    writeFileSync(join(dir, 'wrong-name.json'), file({ name: 'other' }))
    writeFileSync(join(dir, 'notes.txt'), 'ignored')
    const library = loadRecipes(dir)
    expect(library.recipes.map((r) => r.name)).toEqual(['alpha', 'zeta'])
    expect(library.skipped).toEqual(['broken.json', 'wrong-name.json'])
  })

  it('skips a file over 64 KB', () => {
    writeFileSync(join(dir, 'release.json'), file({ steps: [{ text: 'a', pad: 'x'.repeat(70_000) }] }))
    expect(loadRecipes(dir)).toEqual({ recipes: [], skipped: ['release.json'] })
  })

  it('does not follow a symlink or open a folder named like a recipe', () => {
    const outside = mkdtempSync(join(tmpdir(), 'snowy-outside-'))
    writeFileSync(join(outside, 'secret.json'), file({ name: 'linked' }))
    symlinkSync(join(outside, 'secret.json'), join(dir, 'linked.json'))
    mkdirSync(join(dir, 'folder.json'))
    expect(loadRecipes(dir)).toEqual({ recipes: [], skipped: [] })
    rmSync(outside, { recursive: true, force: true })
  })
})

const recipe: Recipe = {
  name: 'release',
  site: 'a.test',
  steps: [
    { text: 'one', stop: false },
    { text: 'two', stop: true },
    { text: 'three', stop: false },
    { text: 'four', stop: true },
    { text: 'five', stop: false }
  ]
}

describe('checkStep', () => {
  it('lets the agent walk forward one step at a time, stops included', () => {
    expect(checkStep(recipe, 0, 1)).toBeNull()
    expect(checkStep(recipe, 1, 2)).toBeNull()
    expect(checkStep(recipe, 2, 3)).toBeNull()
  })

  it('lets the agent jump ahead over steps that are not stops', () => {
    expect(checkStep(recipe, 2, 4)).toBeNull()
  })

  it('refuses to jump past a stop that was not reported, and names it', () => {
    expect(checkStep(recipe, 0, 3)).toContain('Step 2 is a stop')
    expect(checkStep(recipe, 1, 5)).toContain('Step 2 is a stop')
    expect(checkStep(recipe, 3, 5)).toContain('Step 4 is a stop')
  })

  it('lets the agent go back or repeat a step', () => {
    expect(checkStep(recipe, 5, 1)).toBeNull()
    expect(checkStep(recipe, 4, 4)).toBeNull()
  })

  it('refuses a step outside the recipe', () => {
    expect(checkStep(recipe, 0, 0)).toContain('steps 1 to 5')
    expect(checkStep(recipe, 0, 6)).toContain('steps 1 to 5')
  })
})

describe('describeRun', () => {
  it('shows the current step and the next stop after it', () => {
    expect(describeRun('agent', recipe, 1)).toMatchObject({
      step: 1,
      total: 5,
      text: 'one',
      stop: false,
      nextStop: { step: 2, text: 'two' }
    })
  })

  it('skips the current stop when it looks for the next one', () => {
    expect(describeRun('agent', recipe, 2)).toMatchObject({ stop: true, nextStop: { step: 4, text: 'four' } })
  })

  it('has no next stop after the last one', () => {
    expect(describeRun('agent', recipe, 5)).toMatchObject({ stop: false, nextStop: null })
  })
})

describe('RecipeRuns', () => {
  it('remembers the step for each agent and recipe, and replaces it on the next report', () => {
    let changes = 0
    const runs = new RecipeRuns(() => changes++)
    expect(runs.current('a', 'release')).toBe(0)
    runs.record('a', recipe, 1)
    runs.record('b', recipe, 4)
    runs.record('a', recipe, 3)
    expect(runs.current('a', 'release')).toBe(3)
    expect(runs.current('b', 'release')).toBe(4)
    expect(runs.list().map((run) => [run.client, run.step])).toEqual([
      ['a', 3],
      ['b', 4]
    ])
    expect(changes).toBe(3)
  })

  it('starts from 0 again after the last step', () => {
    const runs = new RecipeRuns(() => undefined)
    runs.record('a', recipe, 5)
    expect(checkStep(recipe, runs.current('a', 'release'), 3)).toContain('Step 2 is a stop')
  })

  it('forgets one agent only', () => {
    const runs = new RecipeRuns(() => undefined)
    runs.record('a', recipe, 1)
    runs.record('b', recipe, 1)
    runs.drop('a')
    expect(runs.list().map((run) => run.client)).toEqual(['b'])
  })
})
