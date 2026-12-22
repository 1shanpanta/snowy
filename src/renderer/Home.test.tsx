import { describe, expect, it } from 'vitest'
import { byText, event, findAll, mount, propsOf } from './test-dom'
import type { AgentInfo, AppState } from '../shared/types'
import Home from './Home'

const agent = (client: string): AgentInfo => ({
  client, profiles: ['personal'], connected: false, step: null, tabs: 0, lastAt: 0, stopped: false, waiting: null, inbox: 0
})
const state = (agents: AgentInfo[]) =>
  ({ profiles: [{ id: 'personal', name: 'Personal' }], questions: [], mentions: [], recipeRuns: [], agents }) as unknown as AppState

describe('Home', () => {
  it('keeps the agent kind the user picked when that agent connects', async () => {
    Object.assign(window, { snowy: { commandState: async () => ({ kind: 'ready' }) } })
    const page = await mount(<Home state={state([])} />)
    await page.act(() => propsOf(byText(page.container, 'button', 'Codex')).onClick(event()))
    const commands = () => findAll(page.container, (n) => n.nodeName === 'CODE').map((n) => n.textContent)
    expect(commands()[1]).toContain('--client codex')
    // The user pressed Allow on the card, so the agent is in the list and step 3 comes next.
    await page.render(<Home state={state([agent('codex')])} />)
    expect(commands()[1]).toContain('--client codex')
  })
})
