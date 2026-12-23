import { beforeEach, describe, expect, it, vi } from 'vitest'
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
  it('shows a help request with its tab and no answer field', async () => {
    const openHelp = vi.fn()
    const answerQuestion = vi.fn()
    Object.assign(window.snowy, { openHelp, answerQuestion })
    const question = { id: 'q1', client: 'codex', text: 'Pay the bill', options: ['Done', 'Decline'], askedAt: 0, tabId: 't1' }
    const { state, ...rest } = props([])
    const page = await mount(<Home {...rest} state={{ ...state, questions: [question] }} />)
    expect(page.container.textContent).toContain('codex needs your help')
    expect(findAll(page.container, (n) => n.nodeName === 'INPUT')).toEqual([])
    await page.act(() => propsOf(byText(page.container, 'button', 'Open tab')).onClick(event()))
    await page.act(() => propsOf(byText(page.container, 'button', 'Decline')).onClick(event()))
    expect(openHelp).toHaveBeenCalledWith('q1')
    expect(answerQuestion).toHaveBeenCalledWith('q1', { kind: 'choice', text: 'Decline' })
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
