import { beforeEach, describe, expect, it } from 'vitest'
import { byText, event, findAll, mount, propsOf } from './test-dom'
import type { AgentInfo, AppState } from '../shared/types'
import Home from './Home'

const agent = (client: string): AgentInfo => ({
  client, profiles: ['personal'], connected: false, sessions: 0, step: null, tabs: 0, lastAt: 0, stopped: false, waiting: null, inbox: 0
})
const props = (agents: AgentInfo[]) => ({
  state: { profiles: [{ id: 'personal', name: 'Personal' }], questions: [], mentions: [], recipeRuns: [], agents } as unknown as AppState,
  drafts: {},
  onDrafts: () => undefined
})

describe('Home', () => {
  beforeEach(() => void Object.assign(window, { snowy: { commandState: async () => ({ kind: 'ready' }) } }))

  it('counts the sessions of an agent only above one', async () => {
    const page = await mount(<Home {...props([{ ...agent('codex'), sessions: 1 }])} />)
    expect(page.container.textContent).not.toContain('session')
    await page.render(<Home {...props([{ ...agent('codex'), sessions: 2 }])} />)
    expect(page.container.textContent).toContain('2 sessions')
  })
  it('keeps the agent kind the user picked when that agent connects', async () => {
    const page = await mount(<Home {...props([])} />)
    await page.act(() => propsOf(byText(page.container, 'button', 'Codex')).onClick(event()))
    const commands = () => findAll(page.container, (n) => n.nodeName === 'CODE').map((n) => n.textContent)
    expect(commands()[1]).toContain('--client codex')
    // The user pressed Allow on the card, so the agent is in the list and step 3 comes next.
    await page.render(<Home {...props([agent('codex')])} />)
    expect(commands()[1]).toContain('--client codex')
  })
})
