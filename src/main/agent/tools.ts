import type { WebContents } from 'electron'
import type { ToolName } from '../../shared/tools'
import type { Reply } from '../../shared/types'
import { clickRef, navigateAndWait, pageState, pageText, readOutline, screenshotPage, typeRef, uploadFile } from './cdp'
import { AttachError, readAttachmentText, verifyAttached } from './attachment-files'
import type { Attachment } from './attachments'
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
  try {
    const url = new URL(input)
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href
  } catch {
    // falls through to the error below
  }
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
  attachments: Attached
  /** Resolves after a random pause, or throws when the site is over its per-minute cap. */
  pace: (site: string, guarded: boolean) => Promise<void>
  askUser: (question: string, options: string[]) => Promise<Reply>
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
  { requireWrite, pace, askUser, attachments }: Hooks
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
  const attached = (name: string): Attachment => {
    const file = attachments.find(name)
    if (!file) throw new ToolError('No attached file has that name. Call attached_files.')
    return file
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
    case 'attached_files':
      return attachments.list()
    case 'read_attachment': {
      const file = attached(String(args['name']))
      return { name: file.name, text: await refusal(() => readAttachmentText(file)) }
    }
    case 'upload_file': {
      const { wc } = tabArg()
      const file = attached(String(args['name']))
      const site = siteFacts(wc.getURL())
      await requireWrite(async () => `Upload "${clip(file.name, 60)}" to ${site.host || 'this page'}`, site.guard)
      await pace(site.host, site.guard !== null)
      // The user may have taken a while to answer, so the file is checked again right before it moves.
      await refusal(() => verifyAttached(file))
      const outcome = await uploadFile(wc, Number(args['ref']), file.path, session.client)
      if (outcome === 'gone') throw new ToolError('That element is gone. Call read_page for fresh refs.')
      if (outcome === 'not-a-file-input') throw new ToolError('That element is not a file input.')
      if (outcome === 'not-attached') throw new ToolError('The page did not take the file.')
      return pageState(wc)
    }
    case 'ask_user': {
      const options = Array.isArray(args['options']) ? args['options'].map(String) : []
      return askUser(String(args['question']), options)
    }
    case 'action_status': {
      const found = results.get(String(args['actionId']))
      return found
    }
  }
}
