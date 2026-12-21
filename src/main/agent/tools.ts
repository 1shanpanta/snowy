import type { WebContents } from 'electron'
import type { ToolName } from '../../shared/tools'
import type { Mention } from '../../shared/mentions'
import type { RecipeRun } from '../../shared/recipes'
import type { Reply } from '../../shared/types'
import { httpUrl } from '../../shared/url'
import { clickRef, navigateAndWait, pageState, pageText, readOutline, screenshotPage, typeRef } from './cdp'
import { prepareMention, type MentionDraft, type MentionInput } from './mentions'
import { checkStep, type Recipe, type RecipeLibrary } from './recipes'
import { findInOutline } from './outline'
import type { AgentSession, ResultLog } from './session'
import { siteFacts } from './sites'

export type TabInfo = {
  id: string
  profile: string
  title: string
  url: string
  owner: string | null
  sleeping: boolean
}

export type Host = {
  profiles(): { id: string; name: string }[]
  tabs(ids: Iterable<string>): TabInfo[]
  newTab(profileId: string, url: string, owner: string): string | null
  closeTab(id: string): boolean
  /** The tab's page, waking it if it sleeps. */
  wc(id: string): WebContents | undefined
}

/** An error the agent can read and act on. Anything else is hidden behind a generic message. */
export class ToolError extends Error {}

export function webUrl(input: string): string {
  const url = httpUrl(input)
  if (url) return url
  throw new ToolError('Give a full http or https URL, for example https://example.com')
}

/**
 * Called before a click or type. It resolves when the user allows, and throws when not.
 * `guard` names a guarded site such as Instagram, where the approval covers that site only.
 */
export type RequireWrite = (describe: () => Promise<string>, guard: string | null) => Promise<void>

/** What a tool call may ask of the app: the user's permission to write, and the user's answer to a question. */
export type Hooks = {
  requireWrite: RequireWrite
  /** Resolves after a random pause, or throws when the site is over its per-minute cap. */
  pace: (site: string, guarded: boolean) => Promise<void>
  askUser: (question: string, options: string[]) => Promise<Reply>
  /** Puts a checked mention on the user's board. */
  mention: (draft: MentionDraft) => Mention
  recipes: {
    library: () => RecipeLibrary
    /** The step this agent last reported for a recipe, or 0. */
    current: (name: string) => number
    record: (recipe: Recipe, step: number) => RecipeRun
  }
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}...` : text)

/** One line for the approval card, for example: Click "Learn more" on example.com */
async function describeWrite(tool: ToolName, wc: WebContents, args: Record<string, unknown>): Promise<string> {
  const name = (await readOutline(wc)).find((entry) => entry.ref === Number(args['ref']))?.name || 'an element'
  let site = 'this page'
  try {
    site = new URL(wc.getURL()).hostname
  } catch {
    // keeps the generic wording
  }
  const verb = tool === 'type' ? `Type "${clip(String(args['text']), 60)}" in` : 'Click'
  return `${verb} "${clip(name, 60)}" on ${site}`
}

export async function callTool(
  host: Host,
  session: AgentSession,
  results: ResultLog,
  tool: ToolName,
  args: Record<string, unknown>,
  { requireWrite, pace, askUser, mention, recipes }: Hooks
): Promise<unknown> {
  const tabArg = (): { id: string; wc: WebContents } => {
    const id = String(args['tabId'])
    if (!session.allows(id)) {
      throw new ToolError('That tab is not available to this agent. Call list_tabs, or open one with new_tab.')
    }
    const wc = host.wc(id)
    if (!wc) throw new ToolError('That tab no longer exists.')
    return { id, wc }
  }

  const recipeArg = (): Recipe => {
    const name = String(args['name'])
    const found = recipes.library().recipes.find((recipe) => recipe.name === name)
    if (!found) throw new ToolError(`No recipe named "${name}". Call recipe_list.`)
    return found
  }

  switch (tool) {
    case 'list_profiles':
      return host.profiles().filter((profile) => session.profiles.has(profile.id))
    case 'list_tabs':
      return host.tabs(session.scope)
    case 'new_tab': {
      const profile = String(args['profile'])
      if (!session.profiles.has(profile)) {
        throw new ToolError(
          `Profile "${profile}" is not in this grant. The user can run: snowy connect ${session.client} --profiles ${profile}`
        )
      }
      const id = host.newTab(profile, webUrl(String(args['url'])), session.client)
      if (!id) throw new ToolError('Could not open the tab.')
      session.scope.add(id)
      return { tabId: id }
    }
    case 'close_tab': {
      const { id } = tabArg()
      session.scope.delete(id)
      return { closed: host.closeTab(id) }
    }
    case 'navigate': {
      const { wc } = tabArg()
      await navigateAndWait(wc, webUrl(String(args['url'])))
      return { url: wc.getURL(), title: wc.getTitle() }
    }
    case 'read_page': {
      const { wc } = tabArg()
      return { url: wc.getURL(), title: wc.getTitle(), outline: await readOutline(wc) }
    }
    case 'get_page_text': {
      const { wc } = tabArg()
      return { url: wc.getURL(), text: await pageText(wc) }
    }
    case 'screenshot': {
      const { wc } = tabArg()
      return { url: wc.getURL(), title: wc.getTitle(), ...(await screenshotPage(wc)) }
    }
    case 'find': {
      const { wc } = tabArg()
      return { matches: findInOutline(await readOutline(wc), String(args['query'])) }
    }
    case 'click': {
      const { wc } = tabArg()
      const site = siteFacts(wc.getURL())
      await requireWrite(() => describeWrite(tool, wc, args), site.guard)
      await pace(site.host, site.guard !== null)
      await clickRef(wc, Number(args['ref']), session.client)
      return pageState(wc)
    }
    case 'type': {
      const { wc } = tabArg()
      const site = siteFacts(wc.getURL())
      await requireWrite(() => describeWrite(tool, wc, args), site.guard)
      await pace(site.host, site.guard !== null)
      await typeRef(wc, Number(args['ref']), String(args['text']), args['submit'] === true, session.client)
      return pageState(wc)
    }
    case 'ask_user': {
      const options = Array.isArray(args['options']) ? args['options'].map(String) : []
      return askUser(String(args['question']), options)
    }
    case 'mention': {
      // The server checked the shape against the tool schema.
      const prepared = prepareMention(args as MentionInput, session.profiles)
      if (!prepared.ok) throw new ToolError(prepared.error)
      const { id, profile } = mention(prepared.draft)
      return { id, profile }
    }
    case 'recipe_list': {
      const { recipes: found, skipped } = recipes.library()
      return { recipes: found.map((r) => ({ name: r.name, site: r.site, steps: r.steps.length })), skipped }
    }
    case 'recipe_get': {
      const recipe = recipeArg()
      return { name: recipe.name, site: recipe.site, steps: recipe.steps.map((s, i) => ({ step: i + 1, ...s })) }
    }
    case 'recipe_step': {
      const recipe = recipeArg()
      const step = Number(args['step'])
      const problem = checkStep(recipe, recipes.current(recipe.name), step)
      if (problem) throw new ToolError(problem)
      const { total, text, stop, nextStop } = recipes.record(recipe, step)
      const instruction = stop ? { instruction: 'Stop. Ask the user with ask_user before you do this step.' } : {}
      return { step, total, text, stop, nextStop, ...instruction }
    }
    case 'action_status': {
      const found = results.get(String(args['actionId']))
      return found
    }
  }
}
