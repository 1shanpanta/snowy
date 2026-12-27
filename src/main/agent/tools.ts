import { once } from 'node:events'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { WebContents } from 'electron'
import { clip } from '../../shared/clip'
import { FIND_DEFAULT, OUTLINE_MAX, type ToolName } from '../../shared/tools'
import type { Mention } from '../../shared/mentions'
import type { RecipeRun } from '../../shared/recipes'
import type { Reply } from '../../shared/types'
import { httpUrl, withoutLogin } from '../../shared/url'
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
  type Confirm,
  type ShotTarget
} from './cdp'
import { callDeviceTool, type DeviceAccess, type RequireDevice } from './device-tools'
import { Unanswered } from './gate'
import type { InboxItem } from './inbox'
import { prepareMention, type MentionDraft, type MentionInput } from './mentions'
import type { LogKind, LogResult } from './page-log'
import { checkStep, type Recipe, type RecipeLibrary } from './recipes'
import { findInOutline, outlineLine, pageOf, type OutlineEntry } from './outline'
import type { AgentSession, ResultLog } from './session'
import { fillSecret, hideSecrets, isTextField } from './secret'
import { isSimpleSelector } from './selector'
import { looksLikeSignin, PASSWORD_FIELD_PROBE, waitForSignin, withoutQuery } from './signin'
import { siteFacts, type SiteFacts } from './sites'
import { ToolError } from './tool-error'

/** The element a write is for, and the check that runs right before the input. */
type Target = { node: number; confirm: Confirm }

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
  readLog(id: string, client: string, kind: LogKind, errorsOnly: boolean, cleared: (url: string) => boolean): LogResult
  /** The newest finished download of this agent's tabs, and how many are still running. */
  lastDownload(client: string): { path: string | null; pending: number }
  /** Makes the window draw until the returned function runs. A screenshot needs it. */
  keepDrawing(): () => void
  /** Saves a picture in the agent's download folder, and gives the path. It never replaces a file. */
  saveShot(client: string, name: string, image: string): string
  /** The simulators and emulators the user opened in the Devices panel. */
  devices: DeviceAccess
}

export function webUrl(input: string): string {
  const url = httpUrl(input)
  if (url) return url
  throw new ToolError('Give a full http or https URL, for example https://example.com')
}

/**
 * Called before a click or type. It resolves when the user allows, and throws when not.
 * The approval covers the site of `site` only.
 */
export type RequireWrite = (describe: () => Promise<string>, site: SiteFacts) => Promise<void>

/** The files the user attached to the calling agent. */
export type Attached = { list(): Attachment[]; find(name: string): Attachment | undefined }

/** What a tool call may ask of the app: the user's permission to write, and the user's answer to a question. */
export type Hooks = {
  requireWrite: RequireWrite
  /** Called before an address loads. It resolves at once when nothing needs the user, and throws on a no. */
  requireOpen: (url: string) => Promise<void>
  /** False for an address of a sensitive site that the user did not approve. */
  cleared: (url: string) => boolean
  attachments: Attached
  /** Called before any use of a device, a read too. The approval covers that device only. */
  requireDevice: RequireDevice
  /** Resolves after a random pause, or throws when the site is over its per-minute cap. */
  pace: (site: string, guarded: boolean) => Promise<void>
  askUser: (question: string, options: string[], card?: { tabId: string; timeoutMs: number }) => Promise<Reply>
  /** Throws when the user has the tab of this call, or had it since the call started. */
  refuseTaken: () => void
  /** Aborts when the user hands the tab back. Undefined when the user does not have it. */
  takenSignal: (tabId: string) => AbortSignal | undefined
  /** Shows the agent as waiting on the user until `end` runs. `released` fires when the user presses Continue. */
  beginWait: () => { released: AbortSignal; end: () => void }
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
const HUMAN_DEFAULT_S = 600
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

/** What a card calls the page: its site, or the name of a local file. */
function pageName(url: string): string {
  const { host } = siteFacts(url)
  return host || (url.startsWith('file:') ? clip(basename(fileURLToPath(url)), 60, '...') : '') || 'this page'
}

/** One line for the approval card, for example: Click "Learn more" on example.com */
async function describeWrite(tool: ToolName, wc: WebContents, args: Record<string, unknown>, node: number, page: string): Promise<string> {
  const name = (await readOutline(wc)).entries.find((entry) => entry.ref === node)?.name || 'an element'
  const verb = tool === 'type' ? `Type "${clip(String(args['text']), 60, '...')}" in` : 'Click'
  return `${verb} "${clip(name, 60, '...')}" on ${page}`
}

export async function callTool(
  host: Host,
  session: AgentSession,
  results: ResultLog,
  tool: ToolName,
  args: Record<string, unknown>,
  { requireWrite, requireOpen, cleared, requireDevice, pace, askUser, refuseTaken, takenSignal, beginWait, gone, askSecret, takeInbox, mention, recipes, attachments }: Hooks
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
  /** An action can wait a long time, and the user can stop, revoke, unshare or take over in that time. */
  const stillAllowed = (tabId: string): void => {
    if (gone.aborted || !session.allows(tabId)) throw new ToolError('The user ended the access. Nothing was done.')
    refuseTaken()
  }
  /**
   * Finds the element of the ref, and holds the document and site of the tab as the call starts. The write
   * reads both again in its CDP slot, so an approval or a secret never lands on another page. A new call asks
   * for the guard of the new site.
   */
  const targetOf = async (tabId: string, wc: WebContents): Promise<Target> => {
    const pageChanged = () => new ToolError('The page changed. Call read_page again.')
    const seen = await withCdp(wc, (send) => readDocument(send, wc))
    const node = session.refs.node(tabId, seen, Number(args['ref']))
    if (node === null) throw pageChanged()
    const confirm: Confirm = async (send) => {
      const now = await readDocument(send, wc)
      stillAllowed(tabId)
      if (now !== seen) throw pageChanged()
    }
    return { node, confirm }
  }
  /** The one element a screenshot is of, or nothing for the whole window. */
  const shotTarget = async (tabId: string, wc: WebContents): Promise<ShotTarget | undefined> => {
    const { ref, selector } = args
    if (ref !== undefined && selector !== undefined) throw new ToolError('Give a ref or a selector, not both.')
    if (ref !== undefined) return targetOf(tabId, wc)
    if (selector === undefined) return undefined
    if (!isSimpleSelector(String(selector))) {
      throw new ToolError('Use a simple CSS selector: tag, #id, .class, [data-testid="x"] or :nth-of-type(n).')
    }
    // A selector fits any page, so nothing of a sensitive one that came in between is scrolled or measured.
    const confirm: Confirm = async () => {
      stillAllowed(tabId)
      if (!cleared(wc.getURL())) throw new ToolError('The page changed. Try again.')
    }
    return { selector: String(selector), confirm }
  }
  /** The outline an agent may see: no secrets, and a ref in place of each node id. */
  const outlineFor = async (tabId: string, wc: WebContents): Promise<OutlineEntry[]> => {
    const { doc, entries } = await readOutline(wc, true)
    return session.refs.give(tabId, doc, hideSecrets(wc, entries))
  }
  const offset = Number(args['offset'] ?? 0)
  // Cut only after every entry has its ref, or the refs of two tabs could overlap.
  const linesOf = (entries: OutlineEntry[], limit: number) => {
    const { items, ...rest } = pageOf(entries, offset, Number(args['limit'] ?? limit))
    return { rest, lines: items.map(outlineLine) }
  }
  /** The approval, then the pause, before a write. The access is checked again after each wait. */
  const approveWrite = async (
    tabId: string,
    wc: WebContents,
    describe: (node: number, page: string) => Promise<string>
  ): Promise<Target> => {
    const target = await targetOf(tabId, wc)
    // Both from one address, because the page can move before the card opens.
    const [site, page] = [siteFacts(wc.getURL()), pageName(wc.getURL())]
    await requireWrite(() => describe(target.node, page), site)
    stillAllowed(tabId)
    await pace(site.host, site.guard !== null)
    stillAllowed(tabId)
    return target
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
      return { url: withoutLogin(wc.getURL()), title: wc.getTitle() }
    }
    case 'read_page': {
      const { id, wc } = tabArg()
      // The read waits for a page that loads, so the address and title are taken after it.
      const { rest, lines } = linesOf(await outlineFor(id, wc), OUTLINE_MAX)
      return { url: withoutLogin(wc.getURL()), title: wc.getTitle(), ...rest, outline: lines }
    }
    case 'get_page_text': {
      const { wc } = tabArg()
      const limit = args['limit'] === undefined ? undefined : Number(args['limit'])
      const page = await pageText(wc, offset, limit, args['hidden'] === true)
      return { url: withoutLogin(wc.getURL()), ...page }
    }
    case 'screenshot': {
      const { id, wc } = tabArg()
      const shot = await screenshotPage(wc, host.keepDrawing, await shotTarget(id, wc))
      return { url: withoutLogin(wc.getURL()), title: wc.getTitle(), ...shot }
    }
    case 'find': {
      const { id, wc } = tabArg()
      const { rest, lines } = linesOf(findInOutline(await outlineFor(id, wc), String(args['query'])), FIND_DEFAULT)
      return { ...rest, matches: lines }
    }
    case 'console_log':
    case 'network_log': {
      const kind = tool === 'console_log' ? 'console' : 'network'
      return host.readLog(allowedTab(), session.client, kind, args['errorsOnly'] === true, cleared)
    }
    case 'click': {
      const { id, wc } = tabArg()
      const { node, confirm } = await approveWrite(id, wc, (target, page) => describeWrite(tool, wc, args, target, page))
      await clickRef(wc, node, session.client, confirm)
      return stateOf(wc)
    }
    case 'type': {
      const { id, wc } = tabArg()
      const { node, confirm } = await approveWrite(id, wc, (target, page) => describeWrite(tool, wc, args, target, page))
      const submit = args['submit'] === true
      if (!(await typeRef(wc, node, String(args['text']), submit, session.client, confirm))) {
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
      const { node, confirm } = await approveWrite(
        id,
        wc,
        async (_node, page) => `Upload "${clip(file.name, 60, '...')}" to ${page}`
      )
      // The user may have taken a while to answer, so the file is checked again right before it moves.
      await refusal(() => verifyAttached(file))
      const outcome = await uploadFile(wc, node, file.path, session.client, confirm)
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
        // With the cause, because a tap can land before the command fails.
        throw error instanceof DeviceError ? new ToolError(error.message, { cause: error }) : error
      }
    case 'ask_user': {
      const options = Array.isArray(args['options']) ? args['options'].map(String) : []
      return askUser(String(args['question']), options)
    }
    case 'request_secret': {
      const { id, wc } = tabArg()
      const { node, confirm } = await targetOf(id, wc)
      const field = (await readOutline(wc)).entries.find((entry) => entry.ref === node)
      if (!field || !isTextField(field.role)) {
        throw new ToolError('That ref is not a text field. Call read_page for the refs.')
      }
      // The card is the approval: the user types the value, so no press and hold is asked.
      const value = await askSecret({
        site: pageName(wc.getURL()),
        field: field.name || 'a field',
        label: String(args['label'])
      })
      if (value === null) return { filled: false, reason: 'The user did not enter a value.' }
      if (!(await fillSecret(wc, node, value, confirm))) {
        throw new ToolError('That field is not an input or takes no focus, so nothing was typed.')
      }
      return { filled: true }
    }
    case 'request_human': {
      // Not tabArg, which wakes a sleeping tab.
      const id = allowedTab()
      const stillThere = (): void => {
        if (gone.aborted) throw new Unanswered()
        if (!host.tabs([id])[0]) throw new ToolError('That tab no longer exists.')
        if (!session.allows(id)) throw new ToolError('The user ended the access.')
      }
      stillThere()
      const timeoutMs = Number(args['timeout'] ?? HUMAN_DEFAULT_S) * 1000
      if (args['instructions'] !== undefined) {
        const reply = await askUser(String(args['instructions']), ['Done', 'Decline'], { tabId: id, timeoutMs })
        stillThere()
        if (reply.kind === 'none') return { status: 'timed_out' }
        return { status: reply.text === 'Done' ? 'completed' : 'declined' }
      }
      const handBack = takenSignal(id)
      if (!handBack) return { status: 'completed' }
      const over = AbortSignal.any([handBack, gone, AbortSignal.timeout(timeoutMs)])
      if (!over.aborted) await once(over, 'abort')
      stillThere()
      return { status: handBack.aborted ? 'completed' : 'timed_out' }
    }
    case 'wait_for_signin': {
      const { id, wc } = tabArg()
      const wait = beginWait()
      try {
        const outcome = await waitForSignin({
          isWall: async () => {
            // No script runs in a tab the user took.
            stillAllowed(id)
            return wallOnPage(wc)
          },
          onPageChange: (cb) => onPageChange(wc, cb),
          released: wait.released,
          gone,
          timeoutMs: Number(args['timeout'] ?? SIGNIN_DEFAULT_S) * 1000,
          recheckMs: SIGNIN_RECHECK_MS
        })
        const status = outcome === 'clear' ? 'signed-in' : outcome
        stillAllowed(id)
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
    case 'action_status':
      return args['actionId'] === undefined ? session.writes.latest() : results.get(String(args['actionId']))
  }
}
