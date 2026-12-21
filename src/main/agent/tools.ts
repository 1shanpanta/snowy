import type { WebContents } from 'electron'
import { toolDef, type ToolName } from '../../shared/tools'
import { clickRef, navigateAndWait, pageState, pageText, readOutline, typeRef } from './cdp'
import { findInOutline } from './outline'
import type { AgentSession, ResultLog } from './session'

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

export async function callTool(
  host: Host,
  session: AgentSession,
  results: ResultLog,
  tool: ToolName,
  args: Record<string, unknown>,
  writeEnabled: boolean
): Promise<unknown> {
  if (toolDef(tool).write === true && !writeEnabled) {
    throw new ToolError(
      `READ ONLY: ${tool} changes a page, and snowy blocks that until the approval gate ships. Read tools still work.`
    )
  }

  const tabArg = (): { id: string; wc: WebContents } => {
    const id = String(args['tabId'])
    if (!session.allows(id)) {
      throw new ToolError('That tab is not available to this agent. Call list_tabs, or open one with new_tab.')
    }
    const wc = host.wc(id)
    if (!wc) throw new ToolError('That tab no longer exists.')
    return { id, wc }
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
    case 'find': {
      const { wc } = tabArg()
      return { matches: findInOutline(await readOutline(wc), String(args['query'])) }
    }
    case 'click': {
      const { wc } = tabArg()
      await clickRef(wc, Number(args['ref']), session.client)
      return pageState(wc)
    }
    case 'type': {
      const { wc } = tabArg()
      await typeRef(wc, Number(args['ref']), String(args['text']), args['submit'] === true, session.client)
      return pageState(wc)
    }
    case 'action_status': {
      const found = results.get(String(args['actionId']))
      return found
    }
  }
}
