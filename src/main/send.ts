import { Menu, type BrowserWindow } from 'electron'
import { eligibleAgents, type InboxItem } from './agent/inbox'
import type { AgentServer } from './agent/server'

export type SendTarget = Pick<AgentServer, 'agents' | 'send'>

export type SendOptions = {
  notify: (text: string) => void
  /** Added to the confirmation, for example " (selection not read)". */
  detail?: string
  /** Runs only when an agent took the item. */
  onSent?: () => void
}

/**
 * Sends one item to an agent that has access to the tab's space. One agent gets it at once.
 * With several, a small menu asks which.
 */
export function sendToAgent(
  win: BrowserWindow,
  server: SendTarget,
  profileId: string,
  item: Omit<InboxItem, 'sentAt'>,
  { notify, detail = '', onSent }: SendOptions
): void {
  const clients = eligibleAgents(server.agents(), profileId)
  const deliver = (client: string) => {
    if (!server.send(client, profileId, item)) {
      notify(`${client} cannot receive it now`)
      return
    }
    notify(`Sent to ${client}${detail}`)
    onSent?.()
  }
  const [only] = clients
  if (only === undefined) {
    notify('No agent has access to this space')
  } else if (clients.length === 1) {
    deliver(only)
  } else {
    Menu.buildFromTemplate(clients.map((client) => ({ label: `Send to ${client}`, click: () => deliver(client) }))).popup({
      window: win
    })
  }
}
