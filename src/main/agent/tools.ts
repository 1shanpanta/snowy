import type { WebContents } from 'electron'
import { clip } from '../../shared/clip'
import type { ToolName } from '../../shared/tools'
import type { Mention } from '../../shared/mentions'
import type { RecipeRun } from '../../shared/recipes'
import type { Reply } from '../../shared/types'
import { httpUrl } from '../../shared/url'
import { DeviceError } from '../devices/types'
import { AttachError, readAttachmentText, verifyAttached } from './attachment-files'
import type { Attachment } from './attachments'
import {
  clickRef,
  navigateAndWait,
  pageState,
  pageText,
  readDocument,
  readOutline,
  screenshotPage,
  typeRef,
  uploadFile,
  withCdp,
  type Confirm
} from './cdp'
import { callDeviceTool, type DeviceAccess, type RequireDevice } from './device-tools'
import type { InboxItem } from './inbox'
import { prepareMention, type MentionDraft, type MentionInput } from './mentions'
import type { LogKind, LogResult } from './page-log'
import { checkStep, type Recipe, type RecipeLibrary } from './recipes'
import { findInOutline } from './outline'
import type { AgentSession, ResultLog } from './session'
import { fillSecret, hideSecrets, isTextField } from './secret'
import { looksLikeSignin, PASSWORD_FIELD_PROBE, waitForSignin, withoutQuery } from './signin'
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
  /** What this client may see of the tab's logs. It never wakes a sleeping tab. */
  readLog(id: string, client: string, kind: LogKind, errorsOnly: boolean): LogResult
  /** The newest finished download of this agent's tabs, and how many are still running. */
  lastDownload(client: string): { path: string | null; pending: number }
  /** The simulators and emulators the user opened in the Devices panel. */
  devices: DeviceAccess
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

/** The files the user attached to the calling agent. */
export type Attached = { list(): Attachment[]; find(name: string): Attachment | undefined }

/** What a tool call may ask of the app: the user's permission to write, and the user's answer to a question. */
export type Hooks = {
  requireWrite: RequireWrite
  /** Called before an address loads. It resolves at once when nothing needs the user, and throws on a no. */
  requireOpen: (url: string) => Promise<void>
  attachments: Attached
  /** Called before any use of a device, a read too. The approval covers that device only. */
  requireDevice: RequireDevice
  /** Resolves after a random pause, or throws when the site is over its per-minute cap. */
  pace: (site: string, guarded: boolean) => Promise<void>
  askUser: (question: string, options: string[]) => Promise<Reply>
  /** Shows the agent as waiting on the user until `end` runs. `released` fires when the user presses Continue. */
  beginWait: (kind: 'signin') => { released: AbortSignal; end: () => void }
  /** Fires when the agent's connection closes. */
  gone: AbortSignal
  /** Asks the user to type a secret. Resolves with the value, or null when the user cancels. */
  askSecret: (field: SecretField) => Promise<string | null>
  /** The items the user sent to this agent. Reading clears them. */
  takeInbox: () => InboxItem[]
  /** Puts a checked mention on the user's board. */
  mention: (draft: MentionDraft) => Mention
  recipes: {
    library: () => RecipeLibrary
    /** The step this agent last reported for a recipe, or 0. */
    current: (name: string) => number
    record: (recipe: Recipe, step: number) => RecipeRun
  }
}

/** What the secret card tells the user: where the value goes, and what the agent calls it. */
export type SecretField = { site: string; field: string; label: string }

const SIGNIN_DEFAULT_S = 300
const SIGNIN_RECHECK_MS = 2000

/** Whether the page is a login wall now. Null while it loads, because a half-loaded page says nothing. */
async function wallOnPage(wc: WebContents): Promise<boolean | null> {
  if (wc.isDestroyed()) throw new ToolError('That tab no longer exists.')
  if (wc.isLoading()) return null
  try {
    const passwordField = (await wc.executeJavaScript(PASSWORD_FIELD_PROBE)) === true
    return looksLikeSignin({ url: wc.getURL(), passwordField })
  } catch (error) {
    // The script fails when the page starts to navigate under it. The load event asks again.
    if (wc.isLoading()) return null
    throw error
  }
}

/** A load, a same-page navigation or the tab closing can all change the answer. */
function onPageChange(wc: WebContents, cb: () => void): () => void {
  wc.on('did-stop-loading', cb)
  wc.on('did-navigate-in-page', cb)
  wc.on('destroyed', cb)
  return () => {
    wc.off('did-stop-loading', cb)
    wc.off('did-navigate-in-page', cb)
    wc.off('destroyed', cb)
  }
}

/** Runs a file check and turns its refusal into an error the agent can read. */
async function refusal<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof AttachError) throw new ToolError(error.message)
    throw error
  }
}

/** One line for the approval card, for example: Click "Learn more" on example.com */
async function describeWrite(tool: ToolName, wc: WebContents, args: Record<string, unknown>): Promise<string> {
  const name = (await readOutline(wc)).find((entry) => entry.ref === Number(args['ref']))?.name || 'an element'
  let site = 'this page'
  try {
    site = new URL(wc.getURL()).hostname
  } catch {
    // keeps the generic wording
  }
  const verb = tool === 'type' ? `Type "${clip(String(args['text']), 60, '...')}" in` : 'Click'
  return `${verb} "${clip(name, 60, '...')}" on ${site}`
}

export async function callTool(
  host: Host,
  session: AgentSession,
  results: ResultLog,
  tool: ToolName,
  args: Record<string, unknown>,
  { requireWrite, requireOpen, requireDevice, pace, askUser, beginWait, gone, askSecret, takeInbox, mention, recipes, attachments }: Hooks
): Promise<unknown> {
  const allowedTab = (): string => {
    const id = String(args['tabId'])
    if (!session.allows(id)) {
      throw new ToolError('That tab is not available to this agent. Call list_tabs, or open one with new_tab.')
    }
    return id
  }
  const tabArg = (): { id: string; wc: WebContents } => {
    const id = allowedTab()
    const wc = host.wc(id)
    if (!wc) throw new ToolError('That tab no longer exists.')
    return { id, wc }
  }
  /** An action can wait a long time, and the user can stop, revoke or unshare in that time. */
  const stillAllowed = (tabId: string): void => {
    if (gone.aborted || !session.allows(tabId)) throw new ToolError('The user ended the access. Nothing was done.')
  }
  /**
   * Holds the document and site of the tab as the call starts. The write reads both again in its CDP slot, so
   * an approval or a secret never lands on another page. A new call asks for the guard of the new site.
   */
  const confirmFor = async (tabId: string, wc: WebContents): Promise<Confirm> => {
    const seen = await withCdp(wc, (send) => readDocument(send, wc))
    return async (send) => {
      const now = await readDocument(send, wc)
      stillAllowed(tabId)
      if (now !== seen) throw new ToolError('The page changed. Call read_page again.')
    }
  }
  const stateOf = (wc: WebContents) => pageState(wc, (outline) => hideSecrets(wc, outline))
  const attached = (name: string): Attachment => {
    const file = attachments.find(name)
    if (!file) throw new ToolError('No attached file has that name. Call attached_files.')
    return file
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
      return host.tabs(session.tabs)
    case 'new_tab': {
      const profile = String(args['profile'])
      if (!session.profiles.has(profile)) {
        throw new ToolError(
          `Profile "${profile}" is not in this grant. The user can run: snowy connect ${session.client} --profiles ${profile}`
        )
      }
      const url = webUrl(String(args['url']))
      await requireOpen(url)
      if (gone.aborted || !session.profiles.has(profile)) throw new ToolError('The user ended the access. Nothing was done.')
      const id = host.newTab(profile, url, session.client)
      if (!id) throw new ToolError('Could not open the tab.')
      session.scope.add(id)
      return { tabId: id }
    }
    case 'close_tab': {
      const { id } = tabArg()
      // Not by the tab's owner, which names the client and so matches every session of it.
      if (!session.scope.has(id) || !host.closeTab(id)) {
        return { closed: false, reason: 'This agent did not open that tab, so it stays open and shared.' }
      }
      session.scope.delete(id)
      session.shared.delete(id)
      return { closed: true }
    }
    case 'navigate': {
      const { id } = tabArg()
      const url = webUrl(String(args['url']))
      await requireOpen(url)
      stillAllowed(id)
      // Again, because the user can close the tab while the card waits.
      const { wc } = tabArg()
      await navigateAndWait(wc, url)
      return { url: wc.getURL(), title: wc.getTitle() }
    }
    case 'read_page': {
      const { wc } = tabArg()
      // The read waits for a page that loads, so the address and title are taken after it.
      const outline = hideSecrets(wc, await readOutline(wc))
      return { url: wc.getURL(), title: wc.getTitle(), outline }
    }
    case 'get_page_text': {
      const { wc } = tabArg()
      const text = await pageText(wc)
      return { url: wc.getURL(), text }
    }
    case 'screenshot': {
      const { wc } = tabArg()
      const shot = await screenshotPage(wc)
      return { url: wc.getURL(), title: wc.getTitle(), ...shot }
    }
    case 'find': {
      const { wc } = tabArg()
      return { matches: findInOutline(hideSecrets(wc, await readOutline(wc)), String(args['query'])) }
    }
    case 'console_log':
    case 'network_log': {
      const kind = tool === 'console_log' ? 'console' : 'network'
      return host.readLog(allowedTab(), session.client, kind, args['errorsOnly'] === true)
    }
    case 'click': {
      const { id, wc } = tabArg()
      const confirm = await confirmFor(id, wc)
      const site = siteFacts(wc.getURL())
      await requireWrite(() => describeWrite(tool, wc, args), site.guard)
      stillAllowed(id)
      await pace(site.host, site.guard !== null)
      stillAllowed(id)
      await clickRef(wc, Number(args['ref']), session.client, confirm)
      return stateOf(wc)
    }
    case 'type': {
      const { id, wc } = tabArg()
      const confirm = await confirmFor(id, wc)
      const site = siteFacts(wc.getURL())
      await requireWrite(() => describeWrite(tool, wc, args), site.guard)
      stillAllowed(id)
      await pace(site.host, site.guard !== null)
      stillAllowed(id)
      const submit = args['submit'] === true
      if (!(await typeRef(wc, Number(args['ref']), String(args['text']), submit, session.client, confirm))) {
        throw new ToolError('That element takes no focus, so nothing was typed. Call read_page for the refs.')
      }
      return stateOf(wc)
    }
    case 'last_download':
      return host.lastDownload(session.client)
    case 'attached_files':
      return attachments.list()
    case 'read_attachment': {
      const file = attached(String(args['name']))
      return { name: file.name, text: await refusal(() => readAttachmentText(file)) }
    }
    case 'upload_file': {
      const { id, wc } = tabArg()
      const file = attached(String(args['name']))
      const confirm = await confirmFor(id, wc)
      const site = siteFacts(wc.getURL())
      await requireWrite(async () => `Upload "${clip(file.name, 60, '...')}" to ${site.host || 'this page'}`, site.guard)
      stillAllowed(id)
      await pace(site.host, site.guard !== null)
      stillAllowed(id)
      // The user may have taken a while to answer, so the file is checked again right before it moves.
      await refusal(() => verifyAttached(file))
      const outcome = await uploadFile(wc, Number(args['ref']), file.path, session.client, confirm)
      if (outcome === 'gone') throw new ToolError('That element is gone. Call read_page for fresh refs.')
      if (outcome === 'not-a-file-input') throw new ToolError('That element is not a file input.')
      if (outcome === 'not-attached') throw new ToolError('The page did not take the file.')
      return stateOf(wc)
    }
    case 'device_list':
    case 'device_screenshot':
    case 'device_tap':
    case 'device_swipe':
    case 'device_type':
    case 'device_key':
      try {
        return await callDeviceTool(host.devices, tool, args, { requireDevice, pace, gone })
      } catch (error) {
        throw error instanceof DeviceError ? new ToolError(error.message) : error
      }
    case 'ask_user': {
      const options = Array.isArray(args['options']) ? args['options'].map(String) : []
      return askUser(String(args['question']), options)
    }
    case 'request_secret': {
      const { id, wc } = tabArg()
      const ref = Number(args['ref'])
      const confirm = await confirmFor(id, wc)
      const field = (await readOutline(wc)).find((entry) => entry.ref === ref)
      if (!field || !isTextField(field.role)) {
        throw new ToolError('That ref is not a text field. Call read_page for the refs.')
      }
      // The card is the approval: the user types the value, so no press and hold is asked.
      const value = await askSecret({
        site: siteFacts(wc.getURL()).host || 'this page',
        field: field.name || 'a field',
        label: String(args['label'])
      })
      if (value === null) return { filled: false, reason: 'The user did not enter a value.' }
      if (!(await fillSecret(wc, ref, value, confirm))) {
        throw new ToolError('That field is not an input or takes no focus, so nothing was typed.')
      }
      return { filled: true }
    }
    case 'wait_for_signin': {
      const { wc } = tabArg()
      const wait = beginWait('signin')
      try {
        const outcome = await waitForSignin({
          isWall: () => wallOnPage(wc),
          onPageChange: (cb) => onPageChange(wc, cb),
          released: wait.released,
          gone,
          timeoutMs: Number(args['timeout'] ?? SIGNIN_DEFAULT_S) * 1000,
          recheckMs: SIGNIN_RECHECK_MS
        })
        const status = outcome === 'clear' ? 'signed-in' : outcome
        return { status, url: withoutQuery(wc.getURL()) }
      } finally {
        wait.end()
      }
    }
    case 'inbox':
      return { items: takeInbox() }
    case 'mention': {
      // The server checked the shape against the tool schema.
      // A space the user deleted is never the default.
      const granted = host.profiles().filter((profile) => session.profiles.has(profile.id))
      const prepared = prepareMention(args as MentionInput, new Set(granted.map((profile) => profile.id)))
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
