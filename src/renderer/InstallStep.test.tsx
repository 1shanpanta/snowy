import { describe, expect, it } from 'vitest'
import type { CommandState } from '../shared/types'
import { byClass, byText, event, mount, propsOf } from './test-dom'
import InstallStep from './InstallStep'

const PATH_LINE = 'fish_add_path $HOME/.local/bin'

async function open(start: CommandState, afterInstall: CommandState = start) {
  Object.assign(window, { snowy: { commandState: async () => start, installCommand: async () => afterInstall } })
  const page = await mount(<InstallStep />)
  return {
    text: () => page.container.textContent,
    count: (name: string) => byClass(page.container, name).length,
    press: (label: string) => page.act(() => propsOf(byText(page.container, 'button', label)).onClick(event()))
  }
}

describe('InstallStep', () => {
  it('shows a tick and no button when the command already works', async () => {
    const step = await open({ kind: 'ready' })
    expect(step.count('done')).toBe(1)
    expect(step.count('install')).toBe(0)
  })
  it('replaces the button with the result after an install', async () => {
    const step = await open({ kind: 'missing' }, { kind: 'ready' })
    expect(step.count('done')).toBe(0)
    await step.press('Install the snowy command')
    expect(step.count('done')).toBe(1)
    expect(step.count('install')).toBe(0)
  })
  it('shows the command to run, and asks again, when the terminal cannot find it', async () => {
    const step = await open({ kind: 'path', line: PATH_LINE }, { kind: 'ready' })
    expect(step.text()).toContain(PATH_LINE)
    await step.press('Check again')
    expect(step.text()).not.toContain(PATH_LINE)
  })
  it('says why an install failed and lets the user try again', async () => {
    const step = await open({ kind: 'missing' }, { kind: 'failed', message: 'It was not made by snowy.' })
    await step.press('Install the snowy command')
    expect(step.text()).toContain('It was not made by snowy.')
    expect(step.count('install')).toBe(1)
  })
})
